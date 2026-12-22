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
 * VLC-452 (owner 2026-12-21: "All sales documents in dev and qa should be marked as drafts"): the bar leads with DRAFT,
 * and a faint diagonal DRAFT watermark follows it, on every printed page (the bar alone marked only page 1's top).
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
  // VLC-452 (owner 2026-12-21: "All sales documents in dev and qa should be marked as drafts"): a faint diagonal DRAFT,
  // fixed to the viewport so it stays in view and a browser prints it on every page; it takes no clicks. Character for
  // character VALC's LiveDocsService.DRAFT_MARK_STYLE.
  var MARK_STYLE = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%) rotate(-30deg);pointer-events:none;'
    + 'z-index:2147483000;white-space:nowrap;font-family:\'Open Sans\',Arial,sans-serif;font-weight:800;'
    + 'font-size:min(160px,22vw);line-height:1;letter-spacing:.15em;color:rgba(180,35,24,.13);'
    + '-webkit-print-color-adjust:exact;print-color-adjust:exact';

  /** The environment's label ("Dev", "QA") from a query string, or null: anything else draws nothing. */
  function envFrom(search) {
    var m = /[?&]testing=([^&#]*)/.exec(search || '');
    var v = '';
    try { v = m ? decodeURIComponent(m[1]).trim().toLowerCase() : ''; } catch (e) { v = ''; }
    return Object.prototype.hasOwnProperty.call(ENVS, v) ? ENVS[v] : null;
  }

  /** Puts the banner first in the body and the DRAFT watermark right after it, once. Returns the banner, or null. */
  function draw(doc, env) {
    if (!env || !doc || !doc.body || doc.querySelector('.rr-testing-banner')) return null;
    var mark = doc.createElement('div');
    mark.className = 'rr-draft-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.setAttribute('style', MARK_STYLE);
    mark.textContent = 'DRAFT';
    doc.body.insertBefore(mark, doc.body.firstChild);
    var bar = doc.createElement('div');
    bar.className = 'rr-testing-banner';
    bar.setAttribute('role', 'note');
    bar.setAttribute('style', STYLE);
    bar.textContent = 'DRAFT · For internal testing only · ' + env + ' · Not for customers';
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
