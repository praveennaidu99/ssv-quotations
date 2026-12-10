/* =========================================================
   android-shell.js — the only code that exists because the application is running
   inside an Android app rather than a browser tab.

   It is NOT part of the application. It adds nothing to the business logic, reads no
   business data and changes no numbering. It exists for one reason: Android has a system
   back button, and a WebView with no handler for it walks the user straight out of the
   app — closing the whole program when all they wanted was to dismiss a suggestion list.

   Everything here is decided from the page itself, and every layer is closed by pressing
   the application's OWN controls, so there is no second copy of behaviour that could
   drift from the real thing. Outside a native shell the file does nothing at all, which
   is what keeps the standalone phone HTML and quotation.html unaffected.
   ========================================================= */
(function () {
  'use strict';

  /* The view a phone user starts on and expects "back" to return to. Until Phase 11 the
     application opened on the editor and this was 'editor', which meant back from the
     editor MINIMISED the app. There is a home screen now, so back from anywhere — the
     editor included — comes up to it, and only home minimises. */
  var HOME = 'home';

  /**
   * What a press of the back button should do, worked out from what is on screen.
   *
   * The order is the order the layers are stacked in, so back always takes off the top
   * one. 'minimise' is deliberately the last resort and is NOT an exit: the application
   * saves through a debounce, and killing the process while a write is still in flight is
   * the one way a document typed at a customer's site could be lost. Minimising leaves
   * the process alive, and the page's own visibilitychange flush has already run.
   */
  function backAction(doc) {
    var ac = doc.getElementById('acPanel');
    if (ac && !ac.hidden) return 'close-suggestions';

    /* A row's other-actions menu on the Documents screen. It is a layer like any other, and
       before Phase 11.3.1 back went straight past it to Home, which is the one press that
       loses where the user was. The two cannot be open at once — copying closes the menu
       before it opens anything — so the order between this and a dialog is not observable;
       it is the order asked for. */
    if (doc.querySelector('#histBody .row-menu:not([hidden])')) return 'close-row-menu';

    var modals = doc.querySelectorAll('.modal');
    for (var i = 0; i < modals.length; i++) {
      if (!modals[i].hidden) return 'close-dialog';
    }

    var custView = doc.getElementById('view-customer');
    if (custView && !custView.hidden && doc.getElementById('btnCustBack')) {
      return 'cust-back';
    }

    var tab = doc.querySelector('#tabs .tab.active');
    var view = tab && tab.getAttribute('data-view');
    if (view && view !== HOME) return 'go-home';

    return 'minimise';
  }

  /* The application closes its suggestion list on Escape in the field, and on a press
     anywhere outside the list. Both of those are its own handlers. */
  function closeSuggestions(doc) {
    var el = doc.activeElement;
    if (el && el !== doc.body && el.dispatchEvent) {
      el.dispatchEvent(new KeyboardEvent('keydown',
        { key: 'Escape', bubbles: true, cancelable: true }));
    }
    var ac = doc.getElementById('acPanel');
    if (ac && !ac.hidden) {
      doc.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    }
  }

  /* Escape is how the application closes a row menu, and it also puts focus back on the
     button that opened it — which a press outside does not. Its handler is on the document,
     so the event is dispatched where the application's own keyboard press would arrive. */
  function closeRowMenu(doc) {
    doc.body.dispatchEvent(new KeyboardEvent('keydown',
      { key: 'Escape', bubbles: true, cancelable: true }));
  }

  /* Its own close button, so whatever else that button does still happens. */
  function closeDialog(doc) {
    var modals = doc.querySelectorAll('.modal');
    for (var i = 0; i < modals.length; i++) {
      var m = modals[i];
      if (m.hidden) continue;
      var btn = m.querySelector('.modal-head button, [data-close]');
      if (btn) { btn.click(); } else { m.hidden = true; }
      return;
    }
  }

  function goHome(doc) {
    var b = doc.querySelector('#tabs [data-view="' + HOME + '"]');
    if (b) b.click();
  }

  /** Takes the action and says which one it took, so it can be tested without a phone. */
  function handleBack(doc, plugins) {
    var action = backAction(doc);
    if (action === 'close-suggestions') closeSuggestions(doc);
    else if (action === 'close-row-menu') closeRowMenu(doc);
    else if (action === 'close-dialog') closeDialog(doc);
    else if (action === 'cust-back') { var b = doc.getElementById('btnCustBack'); if (b) b.click(); }
    else if (action === 'go-home') {
      if (typeof window.__ssvNavBack === 'function' && window.__ssvNavBack('home')) return action;
      goHome(doc);
    }
    else if (plugins && plugins.App && plugins.App.minimizeApp) plugins.App.minimizeApp();
    return action;
  }

  var C = window.Capacitor;
  var native = !!(C && typeof C.isNativePlatform === 'function' && C.isNativePlatform());

  /* The seam the tests drive. Present everywhere; active only on a phone. */
  window.SSVAndroid = {
    backAction: backAction,
    handleBack: handleBack,
    native: native,
    version: 2
  };

  if (!native) return;

  var P = C.Plugins || {};
  if (P.App && typeof P.App.addListener === 'function') {
    P.App.addListener('backButton', function () { handleBack(document, P); });
  }
})();
