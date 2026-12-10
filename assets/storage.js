/* =========================================================
   storage.js — the durable store.

   The application keeps its whole database in memory as one object and always has:
   1 MB of documents, products and customers, all of it needed at once by the type-ahead
   and the history screen. That does not change here. What changes is how it is KEPT.

   Until now the entire database was one JSON string in one localStorage key, rewritten
   from scratch on every save. That has two hard limits. localStorage caps at 5-10 MB
   depending on the browser, and at the measured 3.6 KB per document the archive alone
   is 1.07 MB — around a thousand more documents and writes start failing. And because
   there is only ever one value, nothing can say WHICH record changed, so a save costs
   the whole database and a future sync would have nothing to work with.

   IndexedDB fixes both: records are stored individually, transactionally, with no
   practical size limit.

   This module knows about IndexedDB and nothing about SSV. It stores and returns plain
   objects; every rule about what a quotation is stays in app.js.
   ========================================================= */
(function (global) {
'use strict';

const DB_NAME = 'ssv.quotations';
const DB_VERSION = 1;

/* The legacy store. Never written to and never deleted by this module — it is the
   rollback, and it stays until removing it is explicitly approved. */
const LEGACY_KEY = 'ssv.quotationBuilder.v2';

/* Survives a wipe, so erasing everything cannot make the migration run again and
   resurrect the data the user just asked to be rid of. */
const MIGRATED_FLAG = 'ssv.quotations.migrated';

/* Business records are keyed by their own id. settings and meta are single-row stores
   keyed by name, because there is exactly one of each. */
const STORES = {
  documents: { keyPath: 'id', indexes: ['updatedAt', 'deleted'] },
  products:  { keyPath: 'id', indexes: ['updatedAt', 'deleted'] },
  customers: { keyPath: 'id', indexes: ['updatedAt', 'deleted'] },
  settings:  { keyPath: 'key', indexes: [] },
  /* Empty for now. Created here rather than in a later upgrade so that adding sync does
     not need a schema version bump on every installed copy. */
  conflicts: { keyPath: 'id', indexes: ['updatedAt'] },
  meta:      { keyPath: 'key', indexes: [] }
};
const STORE_NAMES = Object.keys(STORES);

/* Which in-memory array maps to which store. */
const COLLECTIONS = [
  { store: 'documents', field: 'quotes' },
  { store: 'products',  field: 'items' },
  { store: 'customers', field: 'customers' }
];

let idb = null;
let ok = false;
let mode = 'none';               /* 'idb' | 'localstorage' | 'none' */
let lastError = null;

/* How long to wait for IndexedDB before deciding it is not coming.

   This is not defensive padding. A page opened straight off the disk — which is how this
   app is used on the PC, by double-clicking the file — has an opaque origin, and Chrome's
   indexedDB.open() there returns a request that fires NO event at all. Not success, not
   error, not blocked: it simply never settles. Without a deadline the app would wait for
   it forever and never start.

   Two situations that could not be less alike were sharing one deadline, and that was a
   bug:

   A page WITHOUT a real origin — opened off the disk — needs a SHORT deadline, because
   the wait is pure loss. The answer is already known to be no; every millisecond spent
   waiting is a blank screen for nothing.

   A page WITH a real origin — served over http or https, which is what both the Windows
   shell and the Android app do — does have storage of its own, and there open() always
   settles: success, error or blocked. For that page the deadline is not a decision, it is
   only a backstop against a version-change deadlock, so it can afford to be generous. It
   costs nothing on a healthy launch, because the promise resolves the moment the request
   fires; it is a ceiling, never a delay.

   The figure matters because it was measured, not guessed. On a real handset the FIRST
   open after installation — the one that creates six object stores and eight indexes on a
   cold storage partition — took 1.2 to 1.5 seconds. Against a flat 1500 ms deadline for
   every platform that is a race, and a race the phone sometimes lost: the app abandoned
   an IndexedDB that was about to open and told its user it was not saving their work,
   which was false. Nothing about a phone justified the short figure — only a page with no
   origin does. */
const OPEN_TIMEOUT_NO_ORIGIN_MS = 1500;
const OPEN_TIMEOUT_ORIGIN_MS = 10000;

/* Whether this page has a real origin of its own, and so real storage of its own.

   Deliberately decided from nothing but the page's own address. This module is not told
   which shell it is running inside and must not learn: the same answer has to come out
   for a page served by the Windows shell, by the Android app, or by an ordinary web
   server, and the only thing they have in common — the only thing that actually decides
   whether the browser will give the page a database — is that the address has an origin. */
function hasRealOrigin() {
  try {
    const loc = global.location || {};
    const protocol = String(loc.protocol || '').toLowerCase();
    if (protocol === 'file:') return false;
    /* A page with no origin reports it as the literal string "null" — that is what a
       file-backed or sandboxed document looks like from the inside. */
    const origin = String(loc.origin == null ? '' : loc.origin);
    if (origin === '' || origin === 'null') return false;
    return protocol === 'http:' || protocol === 'https:';
  } catch (e) {
    return false;              /* cannot tell: assume the short deadline, as before */
  }
}

/** The deadline in force for this page. Exposed because it is worth being able to check. */
function openDeadlineMs() {
  return hasRealOrigin() ? OPEN_TIMEOUT_ORIGIN_MS : OPEN_TIMEOUT_NO_ORIGIN_MS;
}

/* ---------------------------------------------------------
   Opening

   IndexedDB where it works, the old localStorage key where it does not, nothing at all
   where neither is allowed. The fallback matters: opening the file from the disk is the
   normal way this app is used, and there IndexedDB is unavailable, so without it Phase 4
   would have replaced a working app with a blank screen.
   --------------------------------------------------------- */
function localStorageWorks() {
  try {
    const k = LEGACY_KEY + '.probe';
    global.localStorage.setItem(k, '1');
    global.localStorage.removeItem(k);
    return true;
  } catch (e) {
    return false;      /* SecurityError, or QuotaExceededError at zero quota */
  }
}

function openIDB() {
  return new Promise((resolve) => {
    let factory = null;
    try { factory = global.indexedDB; } catch (e) { factory = null; }
    if (!factory) { lastError = 'IndexedDB is not available'; return resolve(false); }

    let settled = false;
    const finish = (v, why) => {
      if (settled) return;
      settled = true;
      if (why) lastError = why;
      resolve(v);
    };
    /* the deadline described above — and it says which of the two cases it is, because a
       message about running from a file is simply untrue on a page that has an origin,
       and a wrong explanation is worse than none */
    const timer = setTimeout(() => finish(false, 'IndexedDB did not respond within ' +
      openDeadlineMs() + ' ms' + (hasRealOrigin()
        ? ' — the browser has storage for this page but did not open it in time'
        : ' — this page is running from a file, where the browser gives it no storage ' +
          'of its own')),
      openDeadlineMs());

    let req;
    try { req = factory.open(DB_NAME, DB_VERSION); }
    catch (e) { clearTimeout(timer); return finish(false, String(e && e.message || e)); }

    req.onupgradeneeded = (e) => {
      const d = e.target.result;
      for (const name of STORE_NAMES) {
        if (d.objectStoreNames.contains(name)) continue;
        const s = d.createObjectStore(name, { keyPath: STORES[name].keyPath });
        for (const ix of STORES[name].indexes) s.createIndex(ix, ix, { unique: false });
      }
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      if (settled) {
        /* The deadline was already missed and the fallback is in use, possibly with
           writes in it. Adopting this handle now would leave the database in two places
           at once, so it is let go instead — closed rather than left holding a lock that
           a later version change would sit behind. The next launch finds a working
           IndexedDB and an untouched localStorage database, which is precisely the case
           the migration was written for, so nothing is lost. */
        try { req.result.close(); } catch (e) {}
        return;
      }
      idb = req.result;
      finish(true);
    };
    req.onerror = () => {
      clearTimeout(timer);
      finish(false, String((req.error && req.error.message) || 'IndexedDB was refused'));
    };
    req.onblocked = () => { clearTimeout(timer); finish(false, 'another copy of this app is open'); };
  });
}

async function open() {
  if (await openIDB()) { mode = 'idb'; ok = true; return true; }
  if (localStorageWorks()) {
    /* Exactly what the app did before Phase 4, byte for byte: one key, whole database.
       Slower and capped at a few megabytes, but working — and it is what a file opened
       from the disk gets. */
    mode = 'localstorage';
    ok = true;
    return true;
  }
  mode = 'none';
  ok = false;
  return false;
}

const available = () => ok;
const errorText = () => lastError;
const storageMode = () => mode;
const describe = () => mode === 'idb' ? DB_NAME + ' v' + DB_VERSION + ' (IndexedDB)'
                     : mode === 'localstorage' ? 'this browser\'s local storage (IndexedDB ' +
                       (hasRealOrigin() ? 'did not open in time'
                                        : 'is not available to a page opened from a file') + ')'
                     : 'nothing — this browser is refusing to store';

/* ---------------------------------------------------------
   The localStorage fallback

   One key, the whole database, read and rewritten — the pre-Phase-4 design, kept because
   it is the only thing that works for a file opened off the disk. Every operation below
   presents the same interface as the IndexedDB path, so nothing above this line in the
   application knows or cares which is in use.
   --------------------------------------------------------- */
function lsRead() {
  try {
    const raw = global.localStorage.getItem(LEGACY_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

function lsWrite(data) {
  global.localStorage.setItem(LEGACY_KEY, JSON.stringify(data));
}

function lsBlank() {
  return { version: 2, settings: null, quotes: [], items: [], customers: [],
           working: null, importLog: null, migrations: {}, bills: [], deletions: [], _meta: {} };
}

function lsApply(plan) {
  const data = lsRead() || lsBlank();
  if (!data._meta) data._meta = {};
  const upsert = (field, recs) => {
    for (const rec of recs || []) {
      const i = (data[field] || []).findIndex((x) => x.id === rec.id);
      if (i >= 0) data[field][i] = rec; else (data[field] = data[field] || []).push(rec);
    }
  };
  upsert('quotes', plan.documents);
  upsert('items', plan.products);
  upsert('customers', plan.customers);
  if (plan.settings) data.settings = plan.settings;
  for (const m of plan.meta || []) {
    data._meta[m.key] = m.value;
    if (m.key === 'working') data.working = m.value;
    if (m.key === 'importLog') data.importLog = m.value;
    if (m.key === 'appMigrations') data.migrations = m.value;
    if (m.key === 'bills') data.bills = m.value;   /* uploaded bills & receipts (2026-11-17) */
    if (m.key === 'deletions') data.deletions = m.value;   /* what was deleted on purpose (2026-11-21) */
  }
  const FIELD = { documents: 'quotes', products: 'items', customers: 'customers' };
  for (const r of plan.remove || []) {
    if (r.store === 'meta') { delete data._meta[r.id]; continue; }
    const f = FIELD[r.store];
    if (f && data[f]) data[f] = data[f].filter((x) => x.id !== r.id);
  }
  lsWrite(data);
}

/* ---------------------------------------------------------
   Transactions
   --------------------------------------------------------- */
function tx(names, mode, body) {
  return new Promise((resolve, reject) => {
    if (!ok) return reject(new Error('storage is not open'));
    let t;
    try { t = idb.transaction(names, mode); }
    catch (e) { return reject(e); }
    let out;
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error || new Error('transaction failed'));
    t.onabort = () => reject(t.error || new Error('transaction aborted'));
    try { out = body(t); }
    catch (e) { try { t.abort(); } catch (e2) {} reject(e); }
  });
}

function readAll(store) {
  if (mode === 'localstorage') {
    const d = lsRead() || lsBlank();
    const FIELD = { documents: 'quotes', products: 'items', customers: 'customers' };
    if (FIELD[store]) return Promise.resolve(d[FIELD[store]] || []);
    if (store === 'meta') {
      return Promise.resolve(Object.keys(d._meta || {}).map((k) => ({ key: k, value: d._meta[k] })));
    }
    return Promise.resolve([]);
  }
  return new Promise((resolve, reject) => {
    if (mode !== 'idb') return reject(new Error('storage is not open'));
    const t = idb.transaction([store], 'readonly');
    const req = t.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function readOne(store, key) {
  return new Promise((resolve, reject) => {
    if (!ok) return reject(new Error('storage is not open'));
    const t = idb.transaction([store], 'readonly');
    const req = t.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/* ---------------------------------------------------------
   Record metadata

   Prepared for synchronisation, which is a later phase:

     updatedAt  when this record last changed, so a sync can tell newer from older
     deleted    reserved for tombstones; always false today, because deletion still
                physically removes the record exactly as it did before
     createdAt  set only where a real one exists

   Deliberately NOT added: a device id. There is nothing to distinguish yet — one
   device, no sync — and a made-up value would be worse than an absent one. It belongs
   with the sync phase that gives it meaning.

   Products and customers have never carried a modification time. Rather than invent
   edit histories they do not have, migration stamps them with the migration timestamp
   and records in meta that this is what those values mean.
   --------------------------------------------------------- */
function stamp(rec, when) {
  const r = Object.assign({}, rec);
  if (!r.updatedAt) r.updatedAt = when;
  if (r.deleted === undefined) r.deleted = false;
  return r;
}

/* ---------------------------------------------------------
   Loading the whole database back into memory
   --------------------------------------------------------- */
async function loadAll() {
  if (mode === 'localstorage') {
    /* the legacy key IS the database in this mode, so there is nothing to migrate */
    const d = lsRead();
    return d && (d.settings || (d.quotes || []).length) ? d : null;
  }
  if (mode !== 'idb') return null;
  const [documents, products, customers, settingsRow, metaRows] = await Promise.all([
    readAll('documents'), readAll('products'), readAll('customers'),
    readOne('settings', 'app'), readAll('meta')
  ]);
  if (!settingsRow && !documents.length && !products.length && !customers.length) return null;

  const meta = {};
  for (const m of metaRows) meta[m.key] = m.value;

  return {
    version: 2,
    settings: settingsRow ? settingsRow.value : null,
    quotes: documents.filter((d) => !d.deleted),
    items: products.filter((p) => !p.deleted),
    customers: customers.filter((c) => !c.deleted),
    working: meta.working || null,
    importLog: meta.importLog || null,
    migrations: meta.appMigrations || {},
    bills: Array.isArray(meta.bills) ? meta.bills : [],
    deletions: Array.isArray(meta.deletions) ? meta.deletions : [],
    archiveMeta: meta.archiveMeta || null,
    _meta: meta
  };
}

/* ---------------------------------------------------------
   Writing

   A plan names exactly the records that changed. This is the whole point of the move:
   editing one product's price writes one product, not the database.
   --------------------------------------------------------- */
async function write(plan) {
  if (mode === 'localstorage') { lsApply(plan); return { written: -1 }; }
  if (mode !== 'idb') return { written: 0 };
  const when = new Date().toISOString();
  const names = [];
  if (plan.documents && plan.documents.length) names.push('documents');
  if (plan.products && plan.products.length) names.push('products');
  if (plan.customers && plan.customers.length) names.push('customers');
  if (plan.settings) names.push('settings');
  if (plan.meta && plan.meta.length) names.push('meta');
  if (plan.conflicts && plan.conflicts.length) names.push('conflicts');
  for (const r of plan.remove || []) if (names.indexOf(r.store) < 0) names.push(r.store);
  if (!names.length) return { written: 0 };

  let written = 0;
  await tx(names, 'readwrite', (t) => {
    for (const [key, store] of [['documents', 'documents'], ['products', 'products'],
                                ['customers', 'customers'], ['conflicts', 'conflicts']]) {
      for (const rec of plan[key] || []) { t.objectStore(store).put(stamp(rec, when)); written++; }
    }
    if (plan.settings) { t.objectStore('settings').put({ key: 'app', value: plan.settings, updatedAt: when }); written++; }
    for (const m of plan.meta || []) { t.objectStore('meta').put({ key: m.key, value: m.value, updatedAt: when }); written++; }
    for (const r of plan.remove || []) { t.objectStore(r.store).delete(r.id); written++; }
  });
  return { written: written };
}

/* Everything at once, in one transaction per run: used by restore, undo and import,
   where a partial result would be worse than none. */
async function replaceAll(data) {
  if (mode === 'localstorage') {
    const keep = lsRead();
    const meta = (keep && keep._meta) || {};
    lsWrite(Object.assign({}, data, { _meta: meta }));
    return;
  }
  if (mode !== 'idb') return;
  const when = new Date().toISOString();
  await tx(['documents', 'products', 'customers', 'settings', 'meta'], 'readwrite', (t) => {
    for (const c of COLLECTIONS) {
      const s = t.objectStore(c.store);
      s.clear();
      for (const rec of data[c.field] || []) s.put(stamp(rec, when));
    }
    t.objectStore('settings').put({ key: 'app', value: data.settings, updatedAt: when });
    /* meta is cleared selectively: schema and the migration record describe the STORE,
       not the data, and must survive a restore of someone else's backup. */
    t.objectStore('meta').put({ key: 'working', value: data.working || null, updatedAt: when });
    t.objectStore('meta').put({ key: 'importLog', value: data.importLog || null, updatedAt: when });
    t.objectStore('meta').put({ key: 'appMigrations', value: data.migrations || {}, updatedAt: when });
    t.objectStore('meta').put({ key: 'bills', value: Array.isArray(data.bills) ? data.bills : [], updatedAt: when });
    t.objectStore('meta').put({ key: 'deletions', value: Array.isArray(data.deletions) ? data.deletions : [], updatedAt: when });
    t.objectStore('meta').put({ key: 'archiveMeta', value: data.archiveMeta || null, updatedAt: when });
  });
}

async function clearAll() {
  if (mode === 'localstorage') {
    /* the wipe button's job, and nothing more: the database goes, the app restarts */
    try { global.localStorage.removeItem(LEGACY_KEY); } catch (e) {}
    return;
  }
  if (mode !== 'idb') return;
  await tx(['documents', 'products', 'customers', 'settings', 'conflicts', 'meta'], 'readwrite', (t) => {
    for (const n of STORE_NAMES) t.objectStore(n).clear();
  });
}

async function counts() {
  if (mode === 'localstorage') {
    const d = lsRead() || lsBlank();
    return { documents: (d.quotes || []).length, products: (d.items || []).length,
             customers: (d.customers || []).length };
  }
  const [d, p, c] = await Promise.all([readAll('documents'), readAll('products'), readAll('customers')]);
  return { documents: d.length, products: p.length, customers: c.length };
}

function getMeta(key) {
  if (mode === 'localstorage') {
    const d = lsRead();
    return Promise.resolve((d && d._meta && d._meta[key]) || null);
  }
  return readOne('meta', key).then((r) => (r ? r.value : null));
}
const setMeta = (key, value) => write({ meta: [{ key: key, value: value }] });

/* ---------------------------------------------------------
   Fingerprinting

   Counts alone cannot show that a migration was faithful: 199 documents in and 199 out
   says nothing about whether a total or a source file survived. This reduces the
   business content to one deterministic string, sorted so that store ordering cannot
   affect it, and hashes it. Same hash before and after means the values came through.
   --------------------------------------------------------- */
function hashString(s) {
  /* FNV-1a, 32-bit. Not a security hash — this only has to notice a changed value. */
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return ('0000000' + h.toString(16)).slice(-8);
}

function fingerprint(data) {
  const j = (v) => (v == null ? '' : String(v));
  const docs = (data.quotes || []).map((q) => [
    q.id, j(q.number), j(q.date), j(q.docType), j(q.layout), j(q.status),
    q.imported ? 'imp' : 'own', j(q.sourceFile), j(q.importStatus), j(q.validationStatus),
    (q.validationIssues || []).length,
    q.frozenTotals ? j(q.frozenTotals.netTotal) + ':' + j(q.frozenTotals.grand) : '',
    (q.lines || []).length,
    (q.lines || []).map((l) => j(l.description) + '~' + j(l.unitPrice) + '~' + j(l.rateExpr) +
                               '~' + j(l.amountOverride) + '~' + j(l.hsn)).join(';'),
    j((q.customer || {}).name), j((q.customer || {}).gstin),
    j(q.descHeading), j(q.projectTitle), j(q.transfer),
    j(q.revision), (q.revisions || []).length, j(q.fromId),
    j(q.otherCharges), (q.numberHistory || []).length
  ].join('|')).sort();

  const prods = (data.items || []).map((p) => [
    p.id, j(p.description), j(p.hsn), j(p.unit), j(p.unitPrice), j(p.latestRate),
    j(p.latestRateDate), j(p.useCount), (p.aliases || []).slice().sort().join(','),
    (p.rateHistory || []).map((r) => j(r.rate) + '@' + j(r.date)).sort().join(';'),
    j(p.sourceFile), j(p.importStatus)
  ].join('|')).sort();

  const custs = (data.customers || []).map((c) => [
    c.id, j(c.name), j(c.gstin), j(c.phone), j(c.email), j(c.state), j(c.pin),
    j(c.address), (c.aliases || []).slice().sort().join(','), j(c.lastUsed), j(c.importStatus)
  ].join('|')).sort();

  const text =
    'DOCUMENTS(' + docs.length + ')\n' + docs.join('\n') +
    '\nPRODUCTS(' + prods.length + ')\n' + prods.join('\n') +
    '\nCUSTOMERS(' + custs.length + ')\n' + custs.join('\n') +
    '\nSETTINGS\n' + JSON.stringify(data.settings || {});

  return {
    hash: hashString(text),
    counts: { documents: docs.length, products: prods.length, customers: custs.length },
    parts: {
      documents: hashString(docs.join('\n')),
      products: hashString(prods.join('\n')),
      customers: hashString(custs.join('\n')),
      settings: hashString(JSON.stringify(data.settings || {}))
    }
  };
}

/* ---------------------------------------------------------
   Migration

   One way, once, and only declared successful after the written records have been read
   back and compared. Nothing is removed from localStorage at any point: if this fails
   the old database is exactly where it was and the app can be rolled back by loading
   the previous version.
   --------------------------------------------------------- */
function readLegacyRaw() {
  try { return global.localStorage.getItem(LEGACY_KEY); } catch (e) { return null; }
}

function legacyExists() { return !!readLegacyRaw(); }

function migrationDone() {
  try { return global.localStorage.getItem(MIGRATED_FLAG) === '1'; } catch (e) { return false; }
}

function markMigrationDone() {
  try { global.localStorage.setItem(MIGRATED_FLAG, '1'); } catch (e) {}
}

/** A parsed legacy database has to look like one before a single record is written. */
function validate(data) {
  const problems = [];
  if (!data || typeof data !== 'object') problems.push('the stored value is not an object');
  else {
    if (!data.settings || typeof data.settings !== 'object') problems.push('settings are missing');
    for (const c of COLLECTIONS) {
      if (data[c.field] !== undefined && !Array.isArray(data[c.field])) {
        problems.push(c.field + ' is not a list');
      }
    }
    const ids = (arr) => (arr || []).filter((r) => !r || !r.id).length;
    if (ids(data.quotes)) problems.push(ids(data.quotes) + ' documents have no id');
    if (ids(data.items)) problems.push(ids(data.items) + ' products have no id');
    if (ids(data.customers)) problems.push(ids(data.customers) + ' customers have no id');
  }
  return problems;
}

/**
 * Steps, in order, stopping at the first failure:
 *   read → parse → validate → fingerprint → write → read back → fingerprint → compare
 * Returns a report either way. `ok` is only true when the two fingerprints agree.
 */
async function migrateFromLegacy(opts) {
  if (mode !== 'idb') {
    return { ok: false, stage: 'unavailable', at: new Date().toISOString(),
             counts: null, before: null, after: null, ms: 0,
             problems: ['IndexedDB is not available here, so there is nowhere to move the ' +
                        'data to. The app is using the same local storage it always has.'] };
  }
  const started = Date.now();
  const report = {
    ok: false, stage: 'read', at: new Date().toISOString(),
    counts: null, before: null, after: null, problems: [], ms: 0
  };
  const fail = (stage, msg) => {
    report.stage = stage;
    report.problems.push(msg);
    report.ms = Date.now() - started;
    return report;
  };

  const raw = readLegacyRaw();
  if (!raw) return fail('read', 'there is no localStorage database to migrate');
  report.legacyBytes = raw.length;

  report.stage = 'parse';
  let data;
  try { data = JSON.parse(raw); }
  catch (e) { return fail('parse', 'the stored database is not valid JSON: ' + e.message); }

  report.stage = 'validate';
  const problems = validate(data);
  if (problems.length) { report.problems = problems; return fail('validate', 'the stored database is not usable'); }

  for (const c of COLLECTIONS) if (!Array.isArray(data[c.field])) data[c.field] = [];

  report.stage = 'fingerprint';
  report.before = fingerprint(data);
  report.counts = report.before.counts;

  /* A verbatim copy of the pre-migration string, kept inside IndexedDB as well as in
     localStorage. Two independent copies of the rollback, in case one store is lost. */
  report.stage = 'snapshot';
  try {
    await write({ meta: [{ key: 'preMigrationSnapshot',
                           value: { raw: raw, takenAt: report.at, bytes: raw.length } }] });
  } catch (e) { return fail('snapshot', 'could not store the pre-migration snapshot: ' + e.message); }

  report.stage = 'write';
  try { await replaceAll(data); }
  catch (e) { return fail('write', 'writing the records failed: ' + (e && e.message || e)); }

  report.stage = 'verify';
  let back;
  try { back = await loadAll(); }
  catch (e) { return fail('verify', 'the written records could not be read back: ' + (e && e.message || e)); }
  if (!back) return fail('verify', 'nothing was found after writing');

  report.after = fingerprint(back);

  for (const c of COLLECTIONS) {
    const a = (data[c.field] || []).length, b = (back[c.field] || []).length;
    if (a !== b) report.problems.push(c.store + ': ' + a + ' before, ' + b + ' after');
  }
  if (report.before.hash !== report.after.hash) {
    for (const k of Object.keys(report.before.parts)) {
      if (report.before.parts[k] !== report.after.parts[k]) {
        report.problems.push(k + ' did not come through unchanged (' +
                             report.before.parts[k] + ' → ' + report.after.parts[k] + ')');
      }
    }
    if (!report.problems.length) report.problems.push('the content fingerprint changed');
  }
  if (!back.settings) report.problems.push('settings were not stored');

  if (report.problems.length) {
    /* Leave IndexedDB as it is for inspection but do NOT mark the migration done, so
       the app keeps using — and the user keeps — the localStorage database. */
    return fail('verify', 'the migrated data does not match the original');
  }

  report.stage = 'record';
  await write({ meta: [
    { key: 'schema', value: { name: DB_NAME, version: DB_VERSION, stores: STORE_NAMES } },
    { key: 'migration', value: {
        at: report.at, from: 'localStorage:' + LEGACY_KEY, legacyBytes: raw.length,
        counts: report.counts, fingerprint: report.before.hash,
        ms: Date.now() - started,
        note: 'updatedAt on products and customers is the migration time, not a real ' +
              'edit time — those records never carried one. No device id was invented; ' +
              'it belongs with the sync phase.'
      } }
  ] });
  if (!opts || opts.markDone !== false) markMigrationDone();

  report.ok = true;
  report.stage = 'done';
  report.ms = Date.now() - started;
  return report;
}

/* ---------------------------------------------------------
   Rollback
   --------------------------------------------------------- */
/** The untouched pre-migration string, from whichever copy is still there. */
async function rollbackSource() {
  const raw = readLegacyRaw();
  if (raw) return { from: 'localStorage', raw: raw };
  try {
    const snap = await getMeta('preMigrationSnapshot');
    if (snap && snap.raw) return { from: 'indexeddb-snapshot', raw: snap.raw };
  } catch (e) {}
  return null;
}

global.SSVStore = {
  DB_NAME: DB_NAME, DB_VERSION: DB_VERSION, LEGACY_KEY: LEGACY_KEY,
  MIGRATED_FLAG: MIGRATED_FLAG, STORE_NAMES: STORE_NAMES,
  open: open, available: available, errorText: errorText,
  storageMode: storageMode, describe: describe,
  openDeadlineMs: openDeadlineMs, hasRealOrigin: hasRealOrigin,
  loadAll: loadAll, write: write, replaceAll: replaceAll, clearAll: clearAll,
  counts: counts, getMeta: getMeta, setMeta: setMeta, readAll: readAll,
  fingerprint: fingerprint, hashString: hashString, validate: validate,
  legacyExists: legacyExists, migrationDone: migrationDone,
  migrateFromLegacy: migrateFromLegacy, rollbackSource: rollbackSource
};
})(typeof window !== 'undefined' ? window : this);
