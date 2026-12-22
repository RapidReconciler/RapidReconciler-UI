/*
 * Owner 2026-12-14: the sales documents say "For internal testing only" when opened from the Dev or QA VALC.
 * Tools/testing-banner.js draws it from the link's ?testing=dev|qa, which only a test VALC adds.
 *
 * What it proves, running the SHIPPED script in a vm against a small stand-in DOM (this repo's CI has no jsdom):
 *   B1 the link's word decides: dev and qa (any case) name themselves; prod, nothing, a lookalike name or a broken
 *      escape draw nothing
 *   B2 ?testing=qa on a loaded page: one banner, first in the body, with VALC's exact words, marked role=note
 *   B3 a page still loading draws it on DOMContentLoaded, not before
 *   B4 drawing twice leaves one banner
 *   B5 CONTROL: no ?testing (a customer's copy, or a production VALC's link) draws nothing
 *   B6 the four sales pages load the script, from ../Tools/
 *   B7 ARM: with the script's insert removed, B2 goes red
 *   B9 VLC-452: the DRAFT watermark, once, right after the bar, fixed and click-through; ARM: without its insert, red
 *
 *   node Tools/test-testing-banner.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(__dirname, 'testing-banner.js'), 'utf8');
const WORDS_QA = 'DRAFT · For internal testing only · QA · Not for customers';

let pass = 0, fail = 0;
function check(what, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + what); }
  else    { fail++; console.log('  FAIL  ' + what + (detail ? '\n          ' + detail : '')); }
}

/** Just enough DOM for the script: elements with attributes, a body whose children are kept in order. */
function fakeDocument(readyState) {
  const listeners = {};
  function element(tag) {
    const attrs = {};
    return {
      tagName: tag.toUpperCase(), className: '', textContent: '',
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
    };
  }
  const first = element('header');
  const body = {
    children: [first],
    get firstChild() { return this.children[0] || null; },
    insertBefore(node, ref) {
      const i = ref ? this.children.indexOf(ref) : this.children.length;
      this.children.splice(i < 0 ? this.children.length : i, 0, node);
      return node;
    },
  };
  return {
    readyState,
    body,
    createElement: element,
    querySelector(sel) {
      const cls = sel.replace(/^\./, '');
      return body.children.find((c) => c.className === cls) || null;
    },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type) { (listeners[type] || []).forEach((fn) => fn()); },
  };
}

/** Runs the script as a page would, with this query string. Returns the document and window. */
function run(src, search, readyState) {
  const document = fakeDocument(readyState || 'complete');
  const window = { location: { search } };
  vm.runInNewContext(src, { window, document });
  return { document, window };
}

function banners(doc) { return doc.body.children.filter((c) => c.className === 'rr-testing-banner'); }
function marks(doc) { return doc.body.children.filter((c) => c.className === 'rr-draft-mark'); }

console.log('B1 the word on the link decides');
{
  const { window } = run(SRC, '');
  const f = window.rrTestingBanner.envFrom;
  check('?testing=qa is QA', f('?testing=qa') === 'QA');
  check('?testing=dev is Dev', f('?testing=dev') === 'Dev');
  check('?testing=QA (any case) is QA', f('?testing=QA') === 'QA');
  check('after another parameter: ?offering=x&testing=qa is QA', f('?offering=x&testing=qa') === 'QA');
  check('?testing=prod draws nothing', f('?testing=prod') === null);
  check('no query draws nothing', f('') === null && f(undefined) === null);
  check('a lookalike name (?testingx=qa) draws nothing', f('?testingx=qa') === null);
  check('a broken escape (?testing=%E0) draws nothing, and does not throw', f('?testing=%E0') === null);
  check('?testing=constructor draws nothing (no prototype lookups)', f('?testing=constructor') === null);
}

console.log('B2 a loaded page opened from the QA VALC');
function b2(src) {
  const { document } = run(src, '?testing=qa', 'complete');
  const b = banners(document);
  return { document, b };
}
{
  const { document, b } = b2(SRC);
  check('one banner', b.length === 1, 'found ' + b.length);
  check('first in the body', document.body.firstChild === b[0]);
  check('VALC\'s exact words', b[0] && b[0].textContent === WORDS_QA, b[0] && JSON.stringify(b[0].textContent));
  check('role=note', b[0] && b[0].getAttribute('role') === 'note');
  check('it prints in colour', b[0] && /print-color-adjust:exact/.test(b[0].getAttribute('style') || ''));
}

console.log('B3 a page still loading');
{
  const { document } = run(SRC, '?testing=dev', 'loading');
  check('nothing before DOMContentLoaded', banners(document).length === 0);
  document.fire('DOMContentLoaded');
  const b = banners(document);
  check('drawn on DOMContentLoaded, naming Dev', b.length === 1 && /· Dev ·/.test(b[0].textContent));
}

console.log('B4 drawing twice');
{
  const { document, window } = run(SRC, '?testing=qa', 'complete');
  window.rrTestingBanner.draw(document, 'QA');
  check('still one banner', banners(document).length === 1);
  check('still one watermark', marks(document).length === 1);
}

console.log('B5 CONTROL: no ?testing');
{
  for (const q of ['', '?offering=v7-upgrade', '?testing=']) {
    const { document } = run(SRC, q, 'complete');
    check('"' + q + '" draws nothing', banners(document).length === 0 && document.body.children.length === 1);
  }
}

console.log('B6 the four sales pages load it, before anything can rewrite the address');
// Measured 2026-12-14 in headless Edge: loaded with defer, the bar was missing on installation prep and the migration
// guide, because each page's section router had already run history.replaceState(null, '', ' ') for the index, which
// drops the query string. So the script loads without defer or async (it reads the address while the head is parsed),
// and B8 keeps the routers from dropping the query (a reload after a router ran would lose the bar otherwise).
const PAGES = ['GSIRRSales/rr-fact-sheet.html', 'GSIRRSales/rr-provisioning.html',
  'GSIRRSales/rr-installation-prep.html', 'RRUniversity/server-migration.html'];
for (const page of PAGES) {
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  const tag = (/<script\b[^>]*\bsrc="\.\.\/Tools\/testing-banner\.js"[^>]*>/.exec(html) || [''])[0];
  check(page + ' loads it', tag !== '');
  check(page + ' loads it without defer or async', tag !== '' && !/\b(defer|async)\b/.test(tag), tag);
  const head = html.indexOf('</head>');
  check(page + ' loads it in the head', head > 0 && html.indexOf(tag) < head);
}

console.log('B8 the section routers keep ?testing in the address');
for (const page of PAGES) {
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  // history.replaceState with a URL that names neither the query nor only a fragment drops the query.
  const bad = (html.match(/history\.replaceState\([^;]*?['"] ['"]/g) || []);
  check(page + ': no replaceState(..., \' \')', bad.length === 0, bad.join(' | '));
}

console.log('B9 VLC-452: the DRAFT watermark');
{
  const { document } = run(SRC, '?testing=qa', 'complete');
  const m = marks(document);
  const style = (m[0] && m[0].getAttribute('style')) || '';
  check('one watermark', m.length === 1, 'found ' + m.length);
  check('right after the bar, the bar still first', document.body.children[0].className === 'rr-testing-banner'
    && document.body.children[1] === m[0]);
  check('it says DRAFT', m[0] && m[0].textContent === 'DRAFT');
  check('fixed, so it prints on every page', /position:fixed/.test(style), style);
  check('takes no clicks', /pointer-events:none/.test(style), style);
  check('hidden from screen readers (the bar says it)', m[0] && m[0].getAttribute('aria-hidden') === 'true');
  check('prints in colour', /print-color-adjust:exact/.test(style));
  const armed = SRC.replace('doc.body.insertBefore(mark, doc.body.firstChild);', '');
  check('ARM: the arm changed the script', armed !== SRC);
  check('ARM: without its insert, "one watermark" goes red',
    marks(run(armed, '?testing=qa', 'complete').document).length === 0);
}

console.log('B7 ARM: the insert removed');
{
  const armed = SRC.replace('doc.body.insertBefore(bar, doc.body.firstChild);', '');
  check('the arm changed the script', armed !== SRC);
  const { b } = b2(armed);
  check('B2\'s "one banner" goes red with it', b.length === 0, 'the arm still drew ' + b.length);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
