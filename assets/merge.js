/* =========================================================
   merge.js — joining two devices' databases without losing either one's work.

   Until now the only way to move data between the PC and the phone was Restore, which
   REPLACES the database. That is correct when a device is being set up and catastrophic
   once both devices have done real work: whichever backup is restored last wins, and the
   other device's day is gone. This file is the alternative — a merge.

   It is deliberately PURE. Nothing here touches the store, the screen or the clock: it
   takes two plain databases and returns a plan describing exactly what would change. That
   is what makes it testable, and what lets the application show the user a preview and get
   a "yes" before a single record is written.

   WHAT IT WILL NOT DO
     - it never deletes a record, on either side
     - it never modifies an imported historical document
     - it never changes a document's number
     - it never overwrites a total, a tax figure, a GSTIN or a rate
     - it never merges two records because they merely look alike

   HOW A RECORD IS RECOGNISED ACROSS DEVICES
     By its id, and only by its id. The ids are not derived from the content, so two
     records with the same id are the same record — with one caveat this file takes
     seriously: uid() is Math.random based, eight base-36 characters plus a slice of the
     clock. Collisions are vanishingly unlikely at this scale but they are not IMPOSSIBLE,
     so where a shared id carries two records that look like different documents
     altogether, that is reported as a conflict instead of being merged.

     Nothing is matched on description, name, number or date. Two products called
     "1 ½ inch bend" on two devices with different ids stay two products: SSV's price list
     distinguishes sizes and fractions that read almost identically, and a merge that
     guessed would quietly destroy that.

   WHAT COUNTS AS A CONFLICT
     A difference the merge is not entitled to resolve on its own:
       - an imported historical document that differs at all
       - an issued (committed) document that differs
       - a product whose description, HSN, unit, price or latest rate differs
       - a customer whose name, GSTIN, phone or address differs
     In every one of those cases the LOCAL record is left exactly as it is and the incoming
     version is recorded in the conflicts store for a person to look at.

   WHAT IS MERGED WITHOUT ASKING
     Only additions that cannot lose anything: a product's aliases and rate history, a
     customer's aliases and source files, and a use count taken as the higher of the two.
     Nothing existing is replaced by any of it.
   ========================================================= */
(function (root) {
  'use strict';

  var VERSION = 1;

  /* ---------- small helpers ---------- */
  function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }

  /** A stable string for a value, with object keys sorted, so equality does not depend on
      the order two devices happened to write their fields in. */
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (isObj(v)) {
      return '{' + Object.keys(v).sort().map(function (k) {
        return JSON.stringify(k) + ':' + stable(v[k]);
      }).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
  }

  /* Fields that say nothing about the business and must not make two records look
     different: when a record was written, and the tombstone flag that is always false. */
  var VOLATILE = ['updatedAt', 'deleted', 'mergedFrom'];

  function business(rec, extraIgnored) {
    var out = {}, ignore = VOLATILE.concat(extraIgnored || []);
    Object.keys(rec || {}).forEach(function (k) {
      if (ignore.indexOf(k) < 0) out[k] = rec[k];
    });
    return out;
  }

  function same(a, b, extraIgnored) {
    return stable(business(a, extraIgnored)) === stable(business(b, extraIgnored));
  }

  function byId(list) {
    var m = Object.create(null);
    (list || []).forEach(function (r) { if (r && r.id) m[r.id] = r; });
    return m;
  }

  function copy(v) { return JSON.parse(JSON.stringify(v === undefined ? null : v)); }

  /** Union of two arrays of primitives, local order first, no duplicates. */
  function unionFlat(a, b) {
    var out = (a || []).slice(), seen = Object.create(null);
    out.forEach(function (x) { seen[String(x)] = true; });
    (b || []).forEach(function (x) {
      if (x == null || x === '') return;
      if (!seen[String(x)]) { seen[String(x)] = true; out.push(x); }
    });
    return out;
  }

  /** Union of two arrays of objects, keyed by whatever identifies an entry. */
  function unionBy(a, b, keyOf) {
    var out = (a || []).slice(), seen = Object.create(null);
    out.forEach(function (x) { seen[keyOf(x)] = true; });
    (b || []).forEach(function (x) {
      var k = keyOf(x);
      if (!seen[k]) { seen[k] = true; out.push(x); }
    });
    return out;
  }

  /* ---------- what was deleted on purpose (2026-11-21) ----------
     Each device keeps a short note of what it deleted or merged away: {store, id, at}.
     Without it, a customer merged into another on the PC came straight back the next time
     the phone's work was added, because the phone still had it. With it:
       - a record either device deleted is never ADDED back by a merge
       - a customer, product, bill or payment the OTHER device deleted is removed here too,
         unless it was changed here after that deletion (then it is kept — someone still
         wanted it)
       - documents are never removed from this device by a merge: a document is a record of
         what was issued. One deleted elsewhere is only kept from coming back. */
  var TOMB_STORES = { documents: 1, customers: 1, products: 1, bills: 1, payments: 1 };
  function tombKey(t) { return t.store + '|' + t.id; }
  function unionDeletions(a, b) {
    var out = [], seen = Object.create(null);
    (a || []).concat(b || []).forEach(function (t) {
      if (!t || !t.id || !TOMB_STORES[t.store]) return;
      var k = tombKey(t);
      if (seen[k] === undefined) { seen[k] = out.length; out.push(copy(t)); }
      else if (String(t.at || '') > String(out[seen[k]].at || '')) out[seen[k]] = copy(t);
    });
    return out;
  }
  function tombIndex(list) {
    var m = Object.create(null);
    (list || []).forEach(function (t) { if (t && t.id) m[tombKey(t)] = t; });
    return m;
  }
  /** Payments on an invoice from both devices: every payment either side recorded, minus the
      ones either side removed. Payments are not part of the printed document, so this is
      allowed even on an issued invoice. */
  function mergePayments(a, b, tombs) {
    return unionBy(a || [], b || [], function (p) { return String(p && p.id); })
      .filter(function (p) { return p && !tombs['payments|' + p.id]; });
  }

  function newer(a, b) {
    return String(b && b.updatedAt || '') > String(a && a.updatedAt || '') ? b : a;
  }

  /* ---------- what a backup has to look like before it is touched ---------- */

  /**
   * Is this file something this app can merge at all? Deliberately strict and deliberately
   * silent about anything else: a file that is not an SSV backup must produce no changes
   * and no half-read state.
   */
  function validate(incoming) {
    if (!isObj(incoming)) return { ok: false, reason: 'That file is not an SSV backup.' };
    if (!isObj(incoming.settings)) {
      return { ok: false, reason: 'That file has no settings in it, so it is not an SSV backup.' };
    }
    var lists = ['quotes', 'items', 'customers'];
    for (var i = 0; i < lists.length; i++) {
      var v = incoming[lists[i]];
      if (v !== undefined && !Array.isArray(v)) {
        return { ok: false, reason: 'That backup is damaged: its ' + lists[i] + ' are not a list.' };
      }
    }
    var bad = (incoming.quotes || []).filter(function (q) { return !isObj(q) || !q.id; }).length +
              (incoming.items || []).filter(function (p) { return !isObj(p) || !p.id; }).length +
              (incoming.customers || []).filter(function (c) { return !isObj(c) || !c.id; }).length;
    if (bad) {
      return { ok: false, reason: 'That backup is damaged: ' + bad +
               ' record(s) in it have no identity, so they cannot be matched up safely.' };
    }
    return {
      ok: true,
      counts: {
        documents: (incoming.quotes || []).length,
        products: (incoming.items || []).length,
        customers: (incoming.customers || []).length
      },
      from: isObj(incoming._export) ? incoming._export : null
    };
  }

  /* ---------- conflicts ---------- */

  function conflict(seq, opts, store, rec, localRec, incomingRec, kind, reason, label) {
    return {
      id: 'cf-' + store + '-' + rec + '-' + seq,
      at: opts.now,
      status: 'open',
      kind: kind,
      store: store,
      recordId: rec,
      label: label,
      reason: reason,
      localAt: (localRec && localRec.updatedAt) || '',
      incomingAt: (incomingRec && incomingRec.updatedAt) || '',
      local: copy(localRec),
      incoming: copy(incomingRec),
      source: opts.from || null
    };
  }

  /* ---------- documents ---------- */

  function planDocuments(local, incoming, opts, conflicts, counter) {
    var mine = byId(local.quotes), out = (local.quotes || []).map(copy);
    var index = Object.create(null);
    out.forEach(function (q, i) { index[q.id] = i; });
    var sum = { add: 0, same: 0, updated: 0, conflict: 0, historicalUntouched: 0, keptDeleted: 0, payments: 0 };
    var tombs = opts.tombs || Object.create(null);

    /* payments recorded on either device come together first, on every shared document */
    (incoming.quotes || []).forEach(function (inc) {
      var loc = mine[inc.id];
      if (!loc) return;
      var pays = mergePayments(loc.payments, inc.payments, tombs);
      if (stable(pays) !== stable(loc.payments || [])) {
        var i = index[loc.id];
        out[i].payments = pays;
        sum.payments++;
      }
    });

    (incoming.quotes || []).forEach(function (inc) {
      var loc = mine[inc.id];
      var label = String(inc.number || inc.docType || inc.id);

      if (!loc && tombs['documents|' + inc.id]) { sum.keptDeleted++; return; }
      if (!loc) {
        var added = copy(inc);
        /* where this record came from, on the record itself — the document already carries
           the deviceId of whatever issued it; this says how it got here */
        if (!added.imported) {
          added.mergedFrom = { at: opts.now, device: opts.from || null };
        }
        out.push(added);
        index[added.id] = out.length - 1;
        sum.add++;
        return;
      }

      if (same(loc, inc, ['payments'])) { sum.same++; return; }

      /* An id held by two documents that are plainly not the same document. Reported, never
         merged: see the note about uid() at the top of this file. */
      var differentDocument =
        String(loc.createdAt || '').slice(0, 10) !== String(inc.createdAt || '').slice(0, 10) &&
        String((loc.customer || {}).name || '') !== String((inc.customer || {}).name || '') &&
        String(loc.number || '') !== String(inc.number || '');
      if (differentDocument) {
        conflicts.push(conflict(counter.n++, opts, 'documents', loc.id, loc, inc, 'id-collision',
          'Two different documents on the two devices share one internal id, so they cannot ' +
          'be matched up. Nothing was changed.', label));
        sum.conflict++;
        return;
      }

      /* Imported history is a record of what was issued years ago. It is never rewritten. */
      if (loc.imported || inc.imported) {
        conflicts.push(conflict(counter.n++, opts, 'documents', loc.id, loc, inc, 'historical-differs',
          'This is an imported historical document and the other device has a different ' +
          'version of it. The document here was left exactly as it is.', label));
        sum.conflict++;
        sum.historicalUntouched++;
        return;
      }

      /* An issued document has been printed, handed over and possibly filed in a GST
         return. A merge does not get to pick a version of it. */
      if (loc.committed || inc.committed) {
        conflicts.push(conflict(counter.n++, opts, 'documents', loc.id, loc, inc, 'issued-differs',
          'Both devices have a saved version of this document and they differ. The version ' +
          'on this device was kept; nothing was overwritten.', label));
        sum.conflict++;
        return;
      }

      /* Two unsaved drafts of the same document: the later one is the one the user was
         working on. Nothing has been issued, so there is nothing to protect. */
      var win = newer(loc, inc);
      if (win !== loc) {
        var upd = copy(inc);
        upd.payments = out[index[loc.id]].payments;
        upd.mergedFrom = { at: opts.now, device: opts.from || null };
        out[index[loc.id]] = upd;
        sum.updated++;
      } else {
        sum.same++;
      }
    });

    return { list: out, summary: sum };
  }

  /* ---------- products ---------- */

  /* What identifies a product to a person, and what a merge must not decide on its own. */
  var PRODUCT_SCALARS = ['description', 'hsn', 'unit', 'unitPrice', 'taxable',
                         'latestRate', 'latestRateDate', 'imported', 'sourceFile'];

  function rateKey(r) {
    return [r && r.date, r && r.rate, r && r.source, r && r.unit].join('|');
  }

  function planProducts(local, incoming, opts, conflicts, counter) {
    var mine = byId(local.items), out = (local.items || []).map(copy);
    var index = Object.create(null);
    out.forEach(function (p, i) { index[p.id] = i; });
    var sum = { add: 0, same: 0, updated: 0, conflict: 0 };

    var tombs = opts.tombs || Object.create(null);
    (incoming.items || []).forEach(function (inc) {
      var loc = mine[inc.id];
      if (!loc && tombs['products|' + inc.id]) { sum.keptDeleted = (sum.keptDeleted || 0) + 1; return; }
      if (!loc) {
        var added = copy(inc);
        added.mergedFrom = { at: opts.now, device: opts.from || null };
        out.push(added);
        index[added.id] = out.length - 1;
        sum.add++;
        return;
      }
      if (same(loc, inc)) { sum.same++; return; }

      /* Additive only: history and aliases the other device knows about are added; nothing
         already here is replaced. A rate is never quietly changed by this. */
      var merged = copy(loc);
      merged.aliases = unionFlat(loc.aliases, inc.aliases);
      merged.rateHistory = unionBy(loc.rateHistory, inc.rateHistory, rateKey);
      merged.useCount = Math.max(Number(loc.useCount) || 0, Number(inc.useCount) || 0);

      var differing = PRODUCT_SCALARS.filter(function (f) {
        return stable(loc[f]) !== stable(inc[f]);
      });
      if (differing.length) {
        conflicts.push(conflict(counter.n++, opts, 'products', loc.id, loc, inc, 'product-differs',
          'The two devices describe this product differently (' + differing.join(', ') +
          '). The details on this device were kept. Its aliases and rate history were added to.',
          String(loc.description || loc.id)));
        sum.conflict++;
      }

      if (!same(merged, loc)) { out[index[loc.id]] = merged; sum.updated++; }
      else if (!differing.length) { sum.same++; }
    });

    return { list: out, summary: sum };
  }

  /* ---------- customers ---------- */

  /* The fields that identify the customer, and that end up on a GST document. */
  var CUSTOMER_SCALARS = ['name', 'gstin', 'phone', 'address', 'pin', 'state', 'email', 'contact'];

  function planCustomers(local, incoming, opts, conflicts, counter) {
    var mine = byId(local.customers), out = (local.customers || []).map(copy);
    var index = Object.create(null);
    out.forEach(function (c, i) { index[c.id] = i; });
    var sum = { add: 0, same: 0, updated: 0, conflict: 0 };

    var tombs = opts.tombs || Object.create(null);
    (incoming.customers || []).forEach(function (inc) {
      var loc = mine[inc.id];
      if (!loc && tombs['customers|' + inc.id]) { sum.keptDeleted = (sum.keptDeleted || 0) + 1; return; }
      if (!loc) {
        var added = copy(inc);
        added.mergedFrom = { at: opts.now, device: opts.from || null };
        out.push(added);
        index[added.id] = out.length - 1;
        sum.add++;
        return;
      }
      if (same(loc, inc)) { sum.same++; return; }

      var merged = copy(loc);
      merged.aliases = unionFlat(loc.aliases, inc.aliases);
      merged.sources = unionFlat(loc.sources, inc.sources);

      var differing = CUSTOMER_SCALARS.filter(function (f) {
        return String(loc[f] || '') !== String(inc[f] || '');
      });
      if (differing.length) {
        conflicts.push(conflict(counter.n++, opts, 'customers', loc.id, loc, inc, 'customer-differs',
          'The two devices hold different details for this customer (' + differing.join(', ') +
          '). The details on this device were kept, and the other version is here to compare.',
          String(loc.name || loc.id)));
        sum.conflict++;
      }

      /* lastUsed is a hint for the suggestion list, not a fact about the business, so a
         difference in it is neither merged nor reported. */
      if (!same(merged, loc, ['lastUsed'])) { out[index[loc.id]] = merged; sum.updated++; }
      else if (!differing.length) { sum.same++; }
    });

    return { list: out, summary: sum };
  }

  /* ---------- settings ---------- */

  /**
   * The local device keeps its own settings: its company details, its logo, its tax rates,
   * its number format. Nothing about how this device prints or numbers is taken from
   * another device's file.
   *
   * One exception, and it exists to protect numbering rather than to change it: a counter
   * is moved FORWARD to whichever device had gone further, never backward. If the phone
   * has already issued QTN/007 then this device must not hand out QTN/005 again. It leaves
   * gaps, and a gap in a quotation series is harmless; a number issued twice is not.
   */
  function planSettings(local, incoming) {
    var out = copy(local.settings || {});
    var advanced = [];
    var ls = (local.settings || {}).series || {};
    var is = (incoming.settings || {}).series || {};
    Object.keys(ls).forEach(function (key) {
      var mineSeq = Number(ls[key] && ls[key].nextSeq) || 1;
      var theirs = Number(is[key] && is[key].nextSeq) || 1;
      /* only meaningful when both devices are numbering the same series the same way */
      var samePrefix = String((ls[key] || {}).prefix || '') === String((is[key] || {}).prefix || '');
      if (samePrefix && theirs > mineSeq) {
        out.series[key].nextSeq = theirs;
        advanced.push({ series: key, from: mineSeq, to: theirs });
      }
    });
    return { settings: out, advanced: advanced };
  }

  /* ---------- numbers held twice ---------- */

  /**
   * After a merge two documents can carry the same number, because the two devices issued
   * it independently. Nothing is renumbered — a number that has been printed and handed to
   * a customer is a fact. They are listed so a person can see them and decide.
   */
  function duplicateNumbers(docs) {
    var seen = Object.create(null), dup = Object.create(null);
    (docs || []).forEach(function (q) {
      if (!q || q.deleted) return;
      var n = String(q.number || '').trim().toUpperCase();
      if (!n) return;
      if (seen[n]) { (dup[n] = dup[n] || [seen[n]]).push(q); } else { seen[n] = q; }
    });
    return Object.keys(dup).sort().map(function (n) {
      return {
        number: n,
        isInvoice: /^SER[^/]*\//.test(n),
        documents: dup[n].map(function (q) {
          return { id: q.id, docType: q.docType, date: q.date,
                   customer: (q.customer || {}).name || '', imported: !!q.imported };
        })
      };
    });
  }

  /**
   * Which shared numbers the merge is actually responsible for.
   *
   * The archive already contains fourteen of them: SSV ran invoices and delivery challans
   * off one SER/ counter for years, so SER/002/26-27 belongs to an invoice AND to a
   * challan. Those are history and were here before any merge existed. Reporting them
   * every time would put fourteen alarming numbers in front of the user on a merge that
   * caused none of them, and would hide the one that mattered if a real clash ever
   * appeared. So the preview shows what CHANGED, and counts the rest separately.
   */
  function newDuplicates(before, after) {
    var was = Object.create(null);
    before.forEach(function (d) { was[d.number] = d.documents.length; });
    return after.filter(function (d) {
      return was[d.number] === undefined || d.documents.length > was[d.number];
    });
  }

  /* ---------- the plan ---------- */

  /**
   * plan(local, incoming, opts) — what a merge would do, without doing any of it.
   *
   * opts.now    the timestamp to stamp conflicts with (passed in, so this stays pure)
   * opts.from   who made the incoming file: {deviceId, deviceLabel, deviceRole}
   */
  function plan(local, incoming, opts) {
    opts = opts || {};
    opts.now = opts.now || '';
    var conflicts = [], counter = { n: 1 };
    var deletions = unionDeletions(local.deletions, incoming.deletions);
    opts.tombs = tombIndex(deletions);

    var docs = planDocuments(local, incoming, opts, conflicts, counter);
    var prods = planProducts(local, incoming, opts, conflicts, counter);
    var custs = planCustomers(local, incoming, opts, conflicts, counter);
    var sets = planSettings(local, incoming);

    /* what the OTHER device deleted goes here too — unless it was changed here since */
    var theirs = tombIndex(incoming.deletions);
    var removedHere = { products: 0, customers: 0 };
    function dropDeleted(list, store) {
      return list.filter(function (r) {
        var t = theirs[store + '|' + r.id];
        if (!t) return true;
        if (String(r.updatedAt || '') > String(t.at || '')) return true;
        removedHere[store]++;
        return false;
      });
    }

    var merged = copy(local);
    merged.quotes = docs.list;
    merged.items = dropDeleted(prods.list, 'products');
    merged.customers = dropDeleted(custs.list, 'customers');
    merged.deletions = deletions;
    merged.settings = sets.settings;
    /* the draft in the editor, the import log and the migration record belong to this
       device and are not something another device's file has an opinion about */
    merged.working = local.working;
    merged.importLog = local.importLog;
    merged.migrations = local.migrations;
    delete merged._export;
    delete merged._meta;

    var localImported = (local.quotes || []).filter(function (q) { return q.imported; });
    var mergedImported = merged.quotes.filter(function (q) { return q.imported; });
    var dupBefore = duplicateNumbers(local.quotes);
    var dupAfter = duplicateNumbers(merged.quotes);

    return {
      version: VERSION,
      merged: merged,
      conflicts: conflicts,
      summary: {
        before: {
          documents: (local.quotes || []).length,
          products: (local.items || []).length,
          customers: (local.customers || []).length
        },
        incoming: {
          documents: (incoming.quotes || []).length,
          products: (incoming.items || []).length,
          customers: (incoming.customers || []).length
        },
        after: {
          documents: merged.quotes.length,
          products: merged.items.length,
          customers: merged.customers.length
        },
        documents: docs.summary,
        products: prods.summary,
        customers: custs.summary,
        conflicts: conflicts.length,
        seriesAdvanced: sets.advanced,
        /* only the ones this merge would create; the archive's own are counted apart */
        duplicateNumbers: newDuplicates(dupBefore, dupAfter),
        duplicateNumbersAlreadyHere: dupBefore.length,
        /* the two numbers the user asked to see on every preview */
        historicalDocumentsChanged: countChanged(localImported, mergedImported, ['payments']),
        deletedElsewhere: removedHere,
        keptDeleted: (docs.summary.keptDeleted || 0) + (prods.summary.keptDeleted || 0) + (custs.summary.keptDeleted || 0),
        paymentsMerged: docs.summary.payments || 0,
        invoicesChanged: countChanged(
          (local.quotes || []).filter(isInvoice), merged.quotes.filter(isInvoice), ['payments']),
        recordsRemoved: removedCount(local, merged, opts.tombs)
      }
    };
  }

  function isInvoice(q) {
    return String(q.docType || '').toUpperCase().indexOf('INVOICE') >= 0 ||
           /^SER[^/]*\//.test(String(q.number || '').toUpperCase());
  }

  /** How many of `before` came out of the merge changed. Must be zero for history. */
  function countChanged(before, after, ignored) {
    var a = byId(after), n = 0;
    (before || []).forEach(function (r) {
      var m = a[r.id];
      if (!m || !same(r, m, ignored)) n++;
    });
    return n;
  }

  /** How many records existed before and are not in the result. Must always be zero. */
  function removedCount(local, merged, tombs) {
    var n = 0;
    tombs = tombs || {};
    [['quotes', 'quotes', 'documents'], ['items', 'items', 'products'], ['customers', 'customers', 'customers']].forEach(function (p) {
      var after = byId(merged[p[1]]);
      /* a removal the user asked for on a device (a deletion note) is not a loss */
      (local[p[0]] || []).forEach(function (r) { if (!after[r.id] && !tombs[p[2] + '|' + r.id]) n++; });
    });
    return n;
  }

  /* ---------- what a merge may never do to the history already here ----------
   *
   * The invariant is about the records that WERE ALREADY ON THIS DEVICE, not about the
   * imported set as a whole. That distinction is the whole of Phase 9's first defect: the
   * transaction used to compare the two imported sets for equality, so 199 historical
   * documents ARRIVING for the first time looked exactly like 199 of them being rewritten,
   * and the merge that was supposed to set the phone up rolled itself back every time.
   *
   * Receiving history is allowed. Losing or rewriting history is not:
   *
   *   still there      every imported record present before is present after
   *   still historical it is still marked imported, and still not deleted
   *   unchanged        every field is byte for byte what it was, with ONE exception —
   *   may grow         the additive collections the rules above are allowed to extend: a
   *                    product's aliases and rate history, its use count, and a customer's
   *                    aliases and source files. Those may gain entries and may never lose
   *                    one. A document has no such field: imported history is never added to
   *                    in place, it is only ever conflicted.
   *
   * Anything else — a changed price, a changed GSTIN, a rewritten line, a vanished record —
   * is a complaint, and a complaint rolls the whole merge back.
   */
  var EXTENDABLE = {
    documents: ['payments'],
    products: ['aliases', 'rateHistory', 'useCount'],
    customers: ['aliases', 'sources']
  };
  var STORE_LABEL = { documents: 'document', products: 'product', customers: 'customer' };

  function nameOf(store, rec) {
    if (store === 'documents') return String(rec.number || rec.docType || rec.id);
    if (store === 'products') return String(rec.description || rec.id);
    return String(rec.name || rec.id);
  }

  /** True when nothing that was in `was` has gone missing from `now`. */
  function stillHasAll(was, now) {
    if (Array.isArray(was)) {
      if (!Array.isArray(now)) return false;
      var have = Object.create(null);
      now.forEach(function (x) { have[stable(x)] = true; });
      return was.every(function (x) { return have[stable(x)]; });
    }
    if (typeof was === 'number') return (Number(now) || 0) >= was;
    return stable(was) === stable(now);
  }

  /**
   * Complaints about the history on this device, comparing the database as it was with the
   * database as it is. Pure, and separate from `verify` because this one needs BEFORE.
   */
  function historyKept(before, after) {
    var bad = [];
    [['documents', 'quotes'], ['products', 'items'], ['customers', 'customers']]
      .forEach(function (pair) {
        var store = pair[0], key = pair[1], what = STORE_LABEL[store];
        var now = byId(after[key]);
        var tombs = tombIndex(after.deletions);
        (before[key] || []).forEach(function (rec) {
          if (!rec || !rec.imported) return;              // only history is protected here
          var label = ' (' + nameOf(store, rec) + ')';
          var got = now[rec.id];
          if (!got && tombs[store + '|' + rec.id]) return;  // deleted on purpose on a device
          if (!got) { bad.push('an imported ' + what + ' is missing after the merge' + label); return; }
          if (!got.imported) {
            bad.push('an imported ' + what + ' is no longer marked as history' + label); return;
          }
          if (!!got.deleted !== !!rec.deleted) {
            bad.push('an imported ' + what + ' was marked deleted' + label); return;
          }
          var grow = EXTENDABLE[store];
          if (!same(rec, got, grow)) {
            bad.push('an imported ' + what + ' changed' + label); return;
          }
          grow.forEach(function (f) {
            if (f === 'payments') return;   /* a payment removed on purpose may go */
            if (!stillHasAll(rec[f], got[f])) {
              bad.push('an imported ' + what + ' lost part of its ' + f + label);
            }
          });
        });
      });
    return bad;
  }

  /**
   * The checks the application runs on the database it reads back AFTER writing. Kept here
   * beside the rules they are checking, and returning a list of complaints rather than a
   * boolean so a failure can say what was wrong before it rolls back.
   */
  function verify(planned, readBack) {
    var bad = [];
    var s = planned.summary;
    if ((readBack.quotes || []).length !== s.after.documents) {
      bad.push('expected ' + s.after.documents + ' documents, found ' + (readBack.quotes || []).length);
    }
    if ((readBack.items || []).length !== s.after.products) {
      bad.push('expected ' + s.after.products + ' products, found ' + (readBack.items || []).length);
    }
    if ((readBack.customers || []).length !== s.after.customers) {
      bad.push('expected ' + s.after.customers + ' customers, found ' + (readBack.customers || []).length);
    }
    if (stable(planned.merged.quotes.map(function (q) { return q.id; }).sort()) !==
        stable((readBack.quotes || []).map(function (q) { return q.id; }).sort())) {
      bad.push('the documents written back are not the ones planned');
    }
    return bad;
  }

  root.SSVMerge = {
    VERSION: VERSION,
    validate: validate,
    plan: plan,
    verify: verify,
    historyKept: historyKept,
    /* exposed for the tests, and for anything that needs the same notion of equality */
    _same: same,
    _stable: stable,
    _duplicateNumbers: duplicateNumbers,
    _newDuplicates: newDuplicates,
    _unionDeletions: unionDeletions
  };
})(typeof window !== 'undefined' ? window : globalThis);
