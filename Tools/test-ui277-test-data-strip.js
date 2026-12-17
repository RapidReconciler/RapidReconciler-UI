/*
 * UI-277 (owner 2026-12-17: "there should be an obvious way to tell which environment you are in without looking at
 * the url"; wording ruled the same day, "Use that wording"). When the active database's category is known and is not
 * PROD, every V8 page shows an amber strip reading exactly "Test data: <database>" and puts "[TEST] " before the tab
 * title. Production shows nothing, and so does a database with no category.
 *
 * Runs the SHIPPED config.js (RR_CONFIG through the end of RRTESTDATA) and sidebar.js's own setActiveDatabase in a vm
 * against a small stand-in DOM (this repo's CI has no jsdom), with a real JWT-shaped token in localStorage, the way a
 * page loads it.
 *
 *   S1  a QA database: one strip, first in <body>, the exact words, role=note, VALC's amber; "[TEST] " on the title
 *   S2  a PROD database: no strip, title untouched
 *   S3  CONTROL: no category (a registration on a Dev or Prod VALC writes none): no strip, title untouched
 *   S4  a category is read case- and space-blind (" test " marks, " prod " does not)
 *   S5  drawn twice: still one strip and one prefix
 *   S6  RRDB.setActive switches in place: QA -> PROD takes the strip and the prefix away, back again puts one of each
 *   S7  sidebar.js's RRV8.setActiveDatabase (Home's picker) re-renders too
 *   S8  two entries share a name (every customer's is RapidReconciler_Prod_V8): the strip follows the SAME entry the
 *       agent address comes from, never a name lookup of its own
 *   S9  a page still loading draws it on DOMContentLoaded
 *   S10 every RRV8 page loads config.js
 *   ARMS: each guard removed in turn turns its own check red
 *
 *   node Tools/test-ui277-test-data-strip.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const RRV8 = path.join(ROOT, 'RRV8');
const CONFIG = fs.readFileSync(path.join(RRV8, 'config.js'), 'utf8').replace(/\r\n/g, '\n');
const SIDEBAR = fs.readFileSync(path.join(RRV8, 'sidebar.js'), 'utf8').replace(/\r\n/g, '\n');
const TITLE = 'Home — RapidReconciler';
const AMBER = '#b45309';

let pass = 0, fail = 0;
function check(what, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + what); }
  else    { fail++; console.log('  FAIL  ' + what + (detail ? '\n          ' + detail : '')); }
}

/* ---- the code under test, sliced from the shipped files ---------------------------------------------------------- */
// A moved anchor throws rather than quietly testing a shorter slice.
function sliceConfig(src) {
  const start = src.indexOf('window.RR_CONFIG = {');
  const head = src.indexOf('window.RRTESTDATA = (function () {');
  const close = head < 0 ? -1 : src.indexOf('\n})();', head);
  if (start < 0 || head < 0 || close < 0) throw new Error('cannot slice config.js (start=' + start + ', head=' + head + ', close=' + close + ')');
  return src.slice(start, close + '\n})();'.length);
}
function sliceSetActiveDatabase(src) {
  const at = src.indexOf('  function setActiveDatabase(db) {');
  const end = at < 0 ? -1 : src.indexOf('\n  }\n', at);
  if (at < 0 || end < 0) throw new Error('cannot find setActiveDatabase in sidebar.js');
  return src.slice(at, end + '\n  }\n'.length);
}

/* ---- a stand-in DOM: just what config.js's top-level blocks touch ------------------------------------------------ */
function fakeDocument(readyState) {
  const listeners = {};
  const byId = {};
  function element(tag) {
    const attrs = {};
    const el = {
      tagName: tag.toUpperCase(), parentNode: null, style: { cssText: '' }, children: [],
      _text: '', _id: '',
      get id() { return el._id; }, set id(v) { el._id = String(v); byId[el._id] = el; },
      get textContent() { return el._text; }, set textContent(v) { el._text = String(v); },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
      querySelector() { return null; },
      appendChild(c) { el.children.push(c); c.parentNode = el; return c; },
      removeChild(c) { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); c.parentNode = null; if (byId[c._id] === c) delete byId[c._id]; return c; },
      insertBefore(c, ref) {
        const i = ref ? el.children.indexOf(ref) : el.children.length;
        el.children.splice(i < 0 ? el.children.length : i, 0, c); c.parentNode = el; return c;
      },
      remove() { if (el.parentNode) el.parentNode.removeChild(el); },
    };
    Object.defineProperty(el, 'firstChild', { get() { return el.children[0] || null; } });
    return el;
  }
  const body = element('body');
  body.appendChild(element('header'));   // the page's own top chrome
  return {
    readyState, title: TITLE, body,
    createElement: element,
    getElementById(id) { const e = byId[id]; return (e && e.parentNode) ? e : null; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type) { (listeners[type] || []).forEach((fn) => fn()); },
  };
}

function token(dbs) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ sub: 'analyst@customer-a.test', dbs }) + '.sig';
}

const QA = { n: 'RapidReconciler_Demo1', uuid: 'u-qa', ip: 'qa.example.test:45001', cat: 'QA' };
const PROD = { n: 'RapidReconciler_Prod_V8', uuid: 'u-prod', ip: 'prod.example.test:45002', cat: 'PROD' };
const NONE = { n: 'RapidReconciler_Prod_V8', uuid: 'u-none', ip: 'none.example.test:45003' };
const LOWER = { n: 'RapidReconciler_Train', uuid: 'u-tr', ip: 'tr.example.test:45004', cat: ' test ' };

/** Load a page: config.js runs against a fresh window holding this token and active database. */
function page(src, dbs, activeName, readyState) {
  const store = { 'rrv8.token': token(dbs) };
  if (activeName) store['rrv8.activeDb'] = activeName;
  const ctx = {};
  ctx.window = ctx;
  ctx.global = ctx;
  ctx.document = fakeDocument(readyState || 'complete');
  ctx.localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; },
  };
  ctx.location = { protocol: 'https:', host: 'rr.example.test', hostname: 'rr.example.test', pathname: '/RRV8/home.html', search: '', href: 'https://rr.example.test/RRV8/home.html' };
  ctx.atob = (b) => Buffer.from(b, 'base64').toString('binary');
  ctx.console = { log() {}, warn() {}, error() {} };
  vm.createContext(ctx);
  new vm.Script(src.config, { filename: 'config.js-slice' }).runInContext(ctx);
  // sidebar.js's own function, bound to this window as sidebar.js binds `global`.
  ctx.__setActiveDatabase = new vm.Script('(function (global) {\n' + src.sidebarFn + '\nreturn setActiveDatabase;\n})(window)').runInContext(ctx);
  return ctx;
}

function strips(ctx) { return ctx.document.body.children.filter((c) => c.id === 'rr-test-data'); }

/* ---- the checks, as a function so the arms can re-run them against broken source --------------------------------- */
function checks(src) {
  const out = [];
  const add = (w, ok, d) => out.push([w, ok, d]);

  // S1
  let p = page(src, [QA, PROD], QA.n);
  let s = strips(p);
  add('S1. QA database: exactly one strip', s.length === 1, s.length + ' strips');
  add('S1. the strip is first in <body>', s.length === 1 && p.document.body.firstChild === s[0]);
  add('S1. the words are exactly "Test data: RapidReconciler_Demo1"', s.length === 1 && s[0].textContent === 'Test data: RapidReconciler_Demo1', s[0] && s[0].textContent);
  add('S1. role=note', s.length === 1 && s[0].getAttribute('role') === 'note');
  add('S1. VALC\'s amber with white text', s.length === 1 && s[0].style.cssText.indexOf('background:' + AMBER) >= 0 && /(^|;)color:#fff(;|$)/.test(s[0].style.cssText), s[0] && s[0].style.cssText);
  add('S1. "[TEST] " before the title', p.document.title === '[TEST] ' + TITLE, p.document.title);

  // S2
  p = page(src, [QA, PROD], PROD.n);
  add('S2. PROD database: no strip', strips(p).length === 0, strips(p).length + ' strips');
  add('S2. PROD database: title untouched', p.document.title === TITLE, p.document.title);

  // S3
  p = page(src, [NONE], NONE.n);
  add('S3. CONTROL: no category, no strip', strips(p).length === 0, strips(p).length + ' strips');
  add('S3. CONTROL: no category, title untouched', p.document.title === TITLE, p.document.title);

  // S4
  p = page(src, [LOWER], LOWER.n);
  add('S4. " test " marks, case- and space-blind', strips(p).length === 1 && strips(p)[0].textContent === 'Test data: RapidReconciler_Train');
  p = page(src, [Object.assign({}, PROD, { cat: ' prod ' })], PROD.n);
  add('S4. " prod " is production, case- and space-blind: no strip', strips(p).length === 0, strips(p).length + ' strips');

  // S5
  p = page(src, [QA], QA.n);
  p.RRTESTDATA.render();
  add('S5. drawn twice: still one strip', strips(p).length === 1, strips(p).length + ' strips');
  add('S5. drawn twice: still one prefix', p.document.title === '[TEST] ' + TITLE, p.document.title);

  // S6
  p = page(src, [QA, PROD], QA.n);
  p.RRDB.setActive(PROD.n);
  add('S6. RRDB.setActive QA -> PROD: the strip goes', strips(p).length === 0, strips(p).length + ' strips');
  add('S6. RRDB.setActive QA -> PROD: the prefix goes', p.document.title === TITLE, p.document.title);
  p.RRDB.setActive(QA.n);
  add('S6. and back to QA: one strip, one prefix', strips(p).length === 1 && p.document.title === '[TEST] ' + TITLE, strips(p).length + ' / ' + p.document.title);

  // S7
  p = page(src, [PROD, QA], PROD.n);
  p.__setActiveDatabase(QA);   // a picker passes the entry it showed (UI-278)
  add('S7. RRV8.setActiveDatabase PROD -> QA draws the strip', strips(p).length === 1 && strips(p)[0].textContent === 'Test data: RapidReconciler_Demo1', strips(p).length + ' strips');

  // S8
  const prodA = { n: 'RapidReconciler_Prod_V8', uuid: 'u-a', ip: 'a.example.test:45101', cat: 'PROD' };
  const testB = { n: 'RapidReconciler_Prod_V8', uuid: 'u-b', ip: 'b.example.test:45102', cat: 'TEST' };
  p = page(src, [prodA, testB], 'RapidReconciler_Prod_V8');
  add('S8. control: the data comes from the first same-named entry', p.RRDB.agentBase() === 'https://a.example.test:45101', p.RRDB.agentBase());
  add('S8. and the strip agrees with it (PROD, no strip)', strips(p).length === 0, strips(p).length + ' strips');

  // S9
  p = page(src, [QA], QA.n, 'loading');
  const before = strips(p).length;
  p.document.fire('DOMContentLoaded');
  add('S9. a loading page draws it on DOMContentLoaded, not before', before === 0 && strips(p).length === 1, before + ' then ' + strips(p).length);

  return out;
}

const SRC = { config: sliceConfig(CONFIG), sidebarFn: sliceSetActiveDatabase(SIDEBAR) };
console.log('UI-277: the RR app says "Test data" on a database that is not production');
checks(SRC).forEach(([w, ok, d]) => check(w, ok, d));

/* ---- S10: every page loads config.js --------------------------------------------------------------------------- */
const pages = fs.readdirSync(RRV8).filter((f) => f.endsWith('.html'));
const missing = pages.filter((f) => !/<script\b[^>]*\bsrc="(?:\.\/)?config\.js(?:\?[^"]*)?"/.test(fs.readFileSync(path.join(RRV8, f), 'utf8')));
check('S10. control: there are RRV8 pages to check', pages.length > 10, pages.length + ' pages');
check('S10. every RRV8 page loads config.js', missing.length === 0, missing.join(', '));

/* ---- mutation arms ------------------------------------------------------------------------------------------------ */
function arm(name, file, from, to, expect) {
  const src = Object.assign({}, SRC);
  const key = file === 'sidebar' ? 'sidebarFn' : 'config';
  src[key] = SRC[key].replace(from, to);
  check('MUTATION ARM ' + name + ': the substitution happened', src[key] !== SRC[key]);
  const bad = checks(src).filter(([, ok]) => !ok).map(([w]) => w);
  check('MUTATION ARM ' + name + ': "' + expect.source + '" fails', bad.some((w) => expect.test(w)), bad.join(' | ') || 'nothing failed');
}
arm('A, PROD is marked too', 'config', "if (!cat || cat === 'PROD') return '';", "if (!cat) return '';", /^S2\. PROD database: no strip/);
arm('B, an unknown category is marked', 'config', "if (!cat || cat === 'PROD') return '';", "if (cat === 'PROD') return '';", /^S3\. CONTROL: no category, no strip/);
arm('C, the prefix is never taken off', 'config', 'if (!db && marked) document.title = title.slice(PREFIX.length);', '', /^S6\. RRDB\.setActive QA -> PROD: the prefix goes/);
arm('D, a second prefix is not guarded', 'config', 'if (db && !marked) document.title', 'if (db) document.title', /^S5\. drawn twice: still one prefix/);
arm('E, RRDB.setActive does not re-render', 'config', 'if (window.RRTESTDATA) window.RRTESTDATA.render();', '', /^S6\. RRDB\.setActive QA -> PROD: the strip goes/);
// UI-278: sidebar.js's setter delegates to RRDB.setActive, which re-renders; cutting the delegation must turn S7 red.
arm('F, sidebar.js does not reach RRDB.setActive', 'sidebar', 'if (global.RRDB) global.RRDB.setActive(db);', '', /^S7\./);
arm('G, the category is read case-sensitively', 'config', "return (typeof c === 'string') ? c.trim().toUpperCase() : '';", "return (typeof c === 'string') ? c : '';", /^S4\. " prod " is production/);
arm('H, a second strip is not guarded', 'config', "if (existing) { existing.textContent = 'Test data: ' + db; return true; }", '', /^S5\. drawn twice: still one strip/);

console.log('RESULT: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
