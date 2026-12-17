/*
 * UI-278 (found 2026-12-17 building UI-277; owner: "Do this task here"). The V8 app remembered the active database by
 * NAME, and every customer's production database is RapidReconciler_Prod_V8, so a user holding two of them picked the
 * second and got the first, on every picker. Now it is remembered by uuid (RRDB.keyOf), every picker hands the setter
 * the ENTRY it showed, sidebar.js delegates to config.js's one resolver, and two same-named databases are labelled
 * apart by their host.
 *
 * Runs the SHIPPED config.js (RR_CONFIG through RRTESTDATA, then RRV8.adminDbChoices and mountDbChooser) and sidebar.js's
 * own _resolveActiveDbIndex and setActiveDatabase in a vm, with a JWT-shaped token in localStorage. A "reload" is a
 * fresh vm over the same storage, which is what every picker does after a switch.
 *
 *   U1  the resolver: a saved uuid finds the SECOND same-named entry; a saved name (from before UI-278) still finds the
 *       first, as it always did; an unknown value falls to 0
 *   U2  RRDB.setActive(the second entry): saves its uuid, points RR_SESSION at it, and the data comes from its agent
 *   U3  after a reload, both resolvers (RRDB.index and sidebar.js's) land on the second entry
 *   U4  sidebar.js's setActiveDatabase(entry) does the same (the user menu, Home, Transactions, In Transit)
 *   U5  an entry with no uuid (the 2036 dev token) is remembered by name
 *   U6  a decoded copy of the entry (a page with no RR_SESSION) is found by its uuid
 *   U7  labels: unique names show the short name only; two Prod_V8 on different hosts add the host; on one host,
 *       host:port; the same database listed twice is not "two"
 *   U8  the admin chooser: two same-named databases are two options with different values and labels, and choosing
 *       the second makes the second active
 *   U9  UI-277's strip follows the switch to the second (a TEST database behind a PROD of the same name)
 *   ARMS: each guard removed in turn turns its own check red
 *
 *   node Tools/test-ui278-active-db-by-uuid.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RRV8 = path.join(__dirname, '..', 'RRV8');
const CONFIG = fs.readFileSync(path.join(RRV8, 'config.js'), 'utf8').replace(/\r\n/g, '\n');
const SIDEBAR = fs.readFileSync(path.join(RRV8, 'sidebar.js'), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
function check(what, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + what); }
  else    { fail++; console.log('  FAIL  ' + what + (detail ? '\n          ' + detail : '')); }
}

/* ---- slices of the shipped files (a moved anchor throws rather than testing less) ------------------------------- */
function between(src, start, endMark, label) {
  const a = src.indexOf(start);
  const b = a < 0 ? -1 : src.indexOf(endMark, a);
  if (a < 0 || b < 0) throw new Error('cannot slice ' + label + ' (start=' + a + ', end=' + b + ')');
  return src.slice(a, b + endMark.length);
}
function slices(config, sidebar) {
  return {
    chooser: between(config, '  window.RRV8.adminDbChoices = function (dbs) {', '\n  };\n', 'adminDbChoices')
      + between(config, '  window.RRV8.mountDbChooser = function (host) {', '\n  };\n', 'mountDbChooser'),
    sidebar: between(sidebar, '  function _resolveActiveDbIndex(dbs) {', '\n  }\n', '_resolveActiveDbIndex')
      + between(sidebar, '  function setActiveDatabase(db) {', '\n  }\n', 'setActiveDatabase'),
  };
}
// The core slice must run from RR_CONFIG through RRNOTICE (RRDB inside it); RRTESTDATA is appended for U9.
function coreSlice(config) {
  const a = config.indexOf('window.RR_CONFIG = {');
  const b = config.indexOf('window.RRTESTDATA = (function () {');
  if (a < 0 || b < 0 || b <= a) throw new Error('cannot slice config.js core');
  return config.slice(a, b);
}

/* ---- a stand-in page -------------------------------------------------------------------------------------------- */
function fakeDocument() {
  const byId = {};
  function element(tag) {
    const attrs = {};
    const el = { tagName: tag, parentNode: null, style: { cssText: '' }, children: [], _id: '', _text: '',
      get id() { return el._id; }, set id(v) { el._id = String(v); byId[el._id] = el; },
      get textContent() { return el._text; }, set textContent(v) { el._text = String(v); },
      setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; },
      appendChild(c) { el.children.push(c); c.parentNode = el; return c; },
      removeChild(c) { el.children.splice(el.children.indexOf(c), 1); c.parentNode = null; return c; },
      insertBefore(c, ref) { const i = ref ? el.children.indexOf(ref) : -1; el.children.splice(i < 0 ? el.children.length : i, 0, c); c.parentNode = el; return c; },
      querySelector() { return null; } };
    Object.defineProperty(el, 'firstChild', { get() { return el.children[0] || null; } });
    return el;
  }
  const body = element('body');
  return { readyState: 'complete', title: 'Home', body, head: element('head'), createElement: element,
    getElementById(id) { const e = byId[id]; return e && e.parentNode ? e : null; }, addEventListener() {} };
}
function token(dbs) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return b64({ alg: 'RS256' }) + '.' + b64({ sub: 'staff@getgsi.test', dbs }) + '.sig';
}

/** One page load over `store`. `hydrate` builds RR_SESSION the way sidebar.js's hydrate does (same entries, resolved index). */
function page(src, store, hydrate) {
  const ctx = {};
  ctx.window = ctx; ctx.global = ctx;
  ctx.document = fakeDocument();
  ctx.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  ctx.location = { protocol: 'https:', host: 'rr.example.test', hostname: 'rr.example.test', pathname: '/RRV8/home.html', search: '', href: '', reload() { ctx.__reloads = (ctx.__reloads || 0) + 1; } };
  ctx.atob = (b) => Buffer.from(b, 'base64').toString('binary');
  ctx.console = { log() {}, warn() {}, error() {} };
  vm.createContext(ctx);
  new vm.Script(src.config, { filename: 'config.js-slice' }).runInContext(ctx);
  ctx.RRV8 = ctx.RRV8 || {};
  new vm.Script(src.chooser, { filename: 'config.js-chooser' }).runInContext(ctx);
  const fns = new vm.Script('(function (global) {\n' + src.sidebar + '\nreturn { resolve: _resolveActiveDbIndex, set: setActiveDatabase };\n})(window)').runInContext(ctx);
  ctx.__sidebar = fns;
  if (hydrate) {
    const dbs = ctx.RRDB.dbs().slice();   // decoded once, as sidebar.js's hydrate keeps payload.dbs
    ctx.RR_SESSION = { dbs, activeDbIndex: fns.resolve(dbs) };
  }
  return ctx;
}

/* ---- fixtures: every customer's production database has the same name --------------------------------------------- */
const A = { n: 'RapidReconciler_Prod_V8', uuid: 'aaaa-1111', ip: 'acme.example.test:45101', cat: 'PROD', t: { adm: true } };
const B = { n: 'RapidReconciler_Prod_V8', uuid: 'bbbb-2222', ip: 'beta.example.test:45102', cat: 'TEST', t: { adm: true } };
const D1 = { n: 'RapidReconciler_Demo1', uuid: 'dddd-3333', ip: 'acme.example.test:45103', cat: 'QA', t: { adm: true } };
const DEV = { n: 'RapidReconciler_Dev', ip: 'localhost:34537' };   // the 2036 dev token: no uuid
const store0 = (dbs, saved) => { const s = { 'rrv8.token': token(dbs) }; if (saved != null) s['rrv8.activeDb'] = saved; return s; };

function checks(src) {
  const out = [];
  const add = (w, ok, d) => out.push([w, ok, d]);

  // U1
  let p = page(src, store0([A, B, D1]));
  add('U1. a saved uuid finds the second same-named entry', p.RRDB.resolveIndex(p.RRDB.dbs(), 'bbbb-2222') === 1);
  add('U1. a saved name (before UI-278) still finds the first, as before', p.RRDB.resolveIndex(p.RRDB.dbs(), 'RapidReconciler_Prod_V8') === 0);
  add('U1. an unknown value falls to 0', p.RRDB.resolveIndex(p.RRDB.dbs(), 'nope') === 0);

  // U2
  let store = store0([A, B, D1], 'aaaa-1111');
  p = page(src, store, true);
  p.RRDB.setActive(p.RR_SESSION.dbs[1]);
  add('U2. setActive(second entry) saves its uuid, not the shared name', store['rrv8.activeDb'] === 'bbbb-2222', store['rrv8.activeDb']);
  add('U2. RR_SESSION points at the second entry', p.RR_SESSION.activeDbIndex === 1, String(p.RR_SESSION.activeDbIndex));
  add('U2. the data comes from the second entry\'s agent', p.RRDB.agentBase() === 'https://beta.example.test:45102', p.RRDB.agentBase());

  // U3
  p = page(src, store, true);
  add('U3. after a reload, RRDB.index() lands on the second', p.RRDB.index() === 1, String(p.RRDB.index()));
  add('U3. after a reload, sidebar.js\'s resolver lands on the second', p.RR_SESSION.activeDbIndex === 1, String(p.RR_SESSION.activeDbIndex));

  // U4
  store = store0([A, B, D1], 'aaaa-1111');
  p = page(src, store, true);
  p.__sidebar.set(p.RR_SESSION.dbs[1]);
  const p4 = page(src, store, true);
  add('U4. sidebar.js setActiveDatabase(second entry) survives the reload on the second', p4.RR_SESSION.activeDbIndex === 1 && store['rrv8.activeDb'] === 'bbbb-2222', store['rrv8.activeDb'] + ' / ' + p4.RR_SESSION.activeDbIndex);

  // U5
  store = store0([D1, DEV]);
  p = page(src, store, true);
  p.RRDB.setActive(p.RR_SESSION.dbs[1]);
  add('U5. an entry with no uuid is remembered by its name', store['rrv8.activeDb'] === 'RapidReconciler_Dev' && page(src, store, true).RRDB.index() === 1, store['rrv8.activeDb']);

  // U6
  store = store0([A, B]);
  p = page(src, store);   // no RR_SESSION: RRDB decodes the token, so the caller's object is a copy
  p.RRDB.setActive(JSON.parse(JSON.stringify(B)));
  add('U6. a decoded copy is found by its uuid', store['rrv8.activeDb'] === 'bbbb-2222' && p.RRDB.index() === 1, store['rrv8.activeDb']);

  // U7
  p = page(src, store0([A]));
  const L = p.RRDB.labelOf;
  add('U7. a unique name is the short name alone', L(D1, [A, D1]) === 'Demo1', L(D1, [A, D1]));
  add('U7. two Prod_V8 on different hosts: the host is added', L(A, [A, B]) === 'Prod_V8 · acme.example.test' && L(B, [A, B]) === 'Prod_V8 · beta.example.test', L(A, [A, B]) + ' | ' + L(B, [A, B]));
  const B2 = Object.assign({}, B, { ip: 'acme.example.test:45199' });
  add('U7. on one host: host:port', L(A, [A, B2]) === 'Prod_V8 · acme.example.test:45101', L(A, [A, B2]));
  add('U7. the same database listed twice is not two', L(A, [A, Object.assign({}, A)]) === 'Prod_V8', L(A, [A, Object.assign({}, A)]));

  // U8
  store = store0([A, B, D1], 'aaaa-1111');
  p = page(src, store, true);
  let listener = null;
  const host = { hidden: true, innerHTML: '', querySelector: () => ({ addEventListener: (ev, fn) => { if (ev === 'change') listener = fn; } }) };
  p.RRV8.mountDbChooser(host);
  const opts = [...host.innerHTML.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)<\/option>/g)].map((m) => ({ v: m[1], sel: !!m[2], l: m[3] }));
  const prod = opts.filter((o) => /^Prod_V8/.test(o.l));
  add('U8. the chooser offers both same-named databases', prod.length === 2, JSON.stringify(opts));
  add('U8. with different values (their uuids)', prod.length === 2 && prod[0].v !== prod[1].v && prod.every((o) => /^(aaaa|bbbb)/.test(o.v)), JSON.stringify(prod));
  add('U8. and different labels', prod.length === 2 && prod[0].l !== prod[1].l, JSON.stringify(prod));
  add('U8. the active one (the first) is the one selected', prod.some((o) => o.sel && o.v === 'aaaa-1111'), JSON.stringify(prod));
  if (listener) listener({ target: { value: 'bbbb-2222' } });
  add('U8. choosing the second makes the second active, after the reload', p.__reloads === 1 && page(src, store, true).RRDB.index() === 1, 'reloads=' + p.__reloads + ' saved=' + store['rrv8.activeDb']);

  // U9
  store = store0([A, B], 'aaaa-1111');
  p = page(src, store, true);
  const before = p.document.getElementById('rr-test-data');
  p.__sidebar.set(p.RR_SESSION.dbs[1]);
  const strip = p.document.getElementById('rr-test-data');
  add('U9. UI-277\'s strip follows the switch to the second (TEST behind a PROD of the same name)', !before && strip && strip.textContent === 'Test data: RapidReconciler_Prod_V8', String(strip && strip.textContent));

  return out;
}

function build(config, sidebar) {
  const s = slices(config, sidebar);
  return { config: coreSlice(config) + '\n' + between(config, 'window.RRTESTDATA = (function () {', '\n})();', 'RRTESTDATA'), chooser: s.chooser, sidebar: s.sidebar };
}

console.log('UI-278: V8 remembers the active database by uuid');
checks(build(CONFIG, SIDEBAR)).forEach(([w, ok, d]) => check(w, ok, d));

/* ---- mutation arms ------------------------------------------------------------------------------------------------ */
function arm(name, file, from, to, expect) {
  const cfg = file === 'config' ? CONFIG.replace(from, to) : CONFIG;
  const sb = file === 'sidebar' ? SIDEBAR.replace(from, to) : SIDEBAR;
  check('MUTATION ARM ' + name + ': the substitution happened', cfg !== CONFIG || sb !== SIDEBAR);
  let bad;
  try { bad = checks(build(cfg, sb)).filter(([, ok]) => !ok).map(([w]) => w); } catch (e) { bad = ['threw: ' + e.message]; }
  check('MUTATION ARM ' + name + ': "' + expect.source + '" fails', bad.some((w) => expect.test(w)), bad.join(' | ') || 'nothing failed');
}
arm('A, the uuid is never matched (name only, as before)', 'config',
  'for (i = 0; i < list.length; i++) if (list[i] && list[i].uuid && String(list[i].uuid) === key) return i;', '',
  /^U1\. a saved uuid finds the second/);
arm('B, setActive saves the name', 'config',
  "var key = i >= 0 ? keyOf(list[i]) :", "var key = i >= 0 ? String(list[i].n) :",
  /^U2\. setActive\(second entry\) saves its uuid/);
arm('C, setActive finds the entry by name, not identity or uuid', 'config',
  "if (typeof db === 'object') { i = list.indexOf(db); if (i < 0) i = find(list, keyOf(db)); }",
  "if (typeof db === 'object') { i = find(list, db.n); }",
  /^U2\. RR_SESSION points at the second entry/);
arm('D, sidebar.js resolves on its own (always the first)', 'sidebar',
  'return global.RRDB ? global.RRDB.resolveIndex(dbs, saved) : 0;', 'return 0;',
  /^U3\. after a reload, sidebar\.js's resolver/);
arm('E, two same-named databases get the same label', 'config',
  'if (!same.length || !host) return s;', 'return s;',
  /^U7\. two Prod_V8 on different hosts/);
arm('F, a shared host is not told apart by port', 'config',
  "return s + ' · ' + (hostClash ? ip : host);", "return s + ' · ' + host;",
  /^U7\. on one host: host:port/);
arm('G, the chooser\'s value is the name again', 'config',
  "var v = String(c.key)", "var v = String(c.n)",
  /^U8\. with different values/);
arm('H, sidebar.js setActiveDatabase does nothing', 'sidebar',
  'if (global.RRDB) global.RRDB.setActive(db);', '',
  /^U4\./);

console.log('RESULT: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
