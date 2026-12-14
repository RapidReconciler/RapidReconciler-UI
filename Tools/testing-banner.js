/* "For internal testing only" on the sales documents this site serves, when they are opened from a test VALC.
 *
 * Owner 2026-12-14: "All of the sales documents in their process flow need a banner saying for internal testing only in
 * both dev and qa. It can be removed once we go to production."
 *
 * This site is one public copy, and customers open these same pages, so the page cannot tell Dev, QA or production
 * apart by itself. The VALC that links it can: on the Dev and QA VALCs every link to a sales document here carries
 * ?testing=dev or ?testing=qa (RapidReconciler-Valc: SalesProcess.Doc#href, and the sidebar's User Docs, from
 * CurrentUserAdvice.salesTesting). The production VALC adds nothing, so a customer's copy, and every link from
 * production, shows no banner, and going live needs no change here.
 *
 * VALC's own sales documents (battlecard, demo script, discovery call guide, Pricing Matrix, contract templates) get the
 * same words from VALC itself (LiveDocsService.withTestingBanner). Keep the two in step.
 *
 * Loaded by GSIRRSales/rr-fact-sheet.html, rr-provisioning.html, rr-installation-prep.html and
 * RRUniversity/server-migration.html, in the head and WITHOUT defer: it reads the address before any page script runs.
 * Deferred, it lost the race on two of the four (measured 2026-12-14): their section routers rewrite the address with
 * history.replaceState first. Test: Tools/test-testing-banner.js.
 */
(function () {
  'use strict';

  var ENVS = { dev: 'Dev', qa: 'QA' };
  var STYLE = 'background:#b42318;color:#fff;font:600 14px/1.4 \'Open Sans\',Arial,sans-serif;letter-spacing:.02em;'
    + 'text-align:center;padding:9px 16px;-webkit-print-color-adjust:exact;print-color-adjust:exact';

  /** The environment's label ("Dev", "QA") from a query string, or null: anything else draws nothing. */
  function envFrom(search) {
    var m = /[?&]testing=([^&#]*)/.exec(search || '');
    var v = '';
    try { v = m ? decodeURIComponent(m[1]).trim().toLowerCase() : ''; } catch (e) { v = ''; }
    return Object.prototype.hasOwnProperty.call(ENVS, v) ? ENVS[v] : null;
  }

  /** Puts the banner first in the body, once. Returns it, or null when there is nothing to draw. */
  function draw(doc, env) {
    if (!env || !doc || !doc.body || doc.querySelector('.rr-testing-banner')) return null;
    var bar = doc.createElement('div');
    bar.className = 'rr-testing-banner';
    bar.setAttribute('role', 'note');
    bar.setAttribute('style', STYLE);
    bar.textContent = 'For internal testing only · ' + env + ' · Not for customers';
    doc.body.insertBefore(bar, doc.body.firstChild);
    return bar;
  }

  window.rrTestingBanner = { envFrom: envFrom, draw: draw };

  var env = envFrom(window.location && window.location.search);
  if (!env) return;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { draw(document, env); });
  } else {
    draw(document, env);
  }
})();
