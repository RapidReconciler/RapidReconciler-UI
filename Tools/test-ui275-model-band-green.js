/* test-ui275-model-band-green.js -- behaviour test for UI-275: the Model DMAAI Table band is green once every
 * excluded GL class is Intended or Fixed.
 *
 *   node Tools/test-ui275-model-band-green.js
 *
 * Owner 2026-12-15, on Home reading "All 5 excluded GL classes reviewed and accepted — $140K remains outside
 * reconciliation" with no colour: "That's not how the band should work. If all the excluded codes are intended or
 * fixed, the band should be green." That reverses the 2026-08-08 rule (accepted is not clean). It also exposed that
 * RRV8.excluded.progress counted ANY status as reviewed, so a slice marked "Needs review" read as accepted.
 *
 * The shipped RRV8.excluded block is run out of config.js, and the shipped _analystModelBandHtml out of home.html;
 * green on Home is the band drawing .alh-cleared-tick (home.html toggles is-clear on exactly that).
 *
 *   G1  every slice Intended or Fixed: nothing open, and the band draws the tick and still names the value outside
 *   G2  one slice "Needs review": its class is open, the band warns and names the code, no tick
 *   G3  one slice with no verdict: the same (unchanged)
 *   G4  no excluded class at all: the tick, "All GL classes accounted for" (unchanged)
 *
 * MUTATION CONTROLS: (a) the band's settled branch without the tick (as before UI-275) reddens G1 only; (b) progress
 * counting any status (as before UI-275) reddens G2 only.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const CONFIG = read('RRV8/config.js');
const HOME = read('RRV8/home.html');

function between(src, start, end, label) {
  const i = src.indexOf(start), j = src.indexOf(end, i);
  if (i < 0 || j < 0 || src.indexOf(start, i + 1) >= 0) {
    console.log('HARNESS BROKEN: ' + label + ' anchors not found exactly once');
    process.exit(1);
  }
  return src.slice(i, j);
}
const EX_START = "(function () {\n  'use strict';\n  // Field access is case-tolerant";
const EX_END = '\n})();';
const BAND_START = '  function _analystModelBandHtml(co, routes, excl, ccy) {';
const BAND_END = '\n  // The band is fed by TWO independent reads';

function run(config, home, reviews, verdict) {
  const sandbox = {
    window: { RRV8: {} }, console,
    esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    activeDb: () => ({ n: 'RapidReconciler_Prod_V8' }),
    aiOrViewBtn: () => '<a class="alh-act ai">AI</a>',
    _ccyAmt: (ccy, v) => '$' + Number(v).toFixed(2),
    _bandHelpHtml: () => ''
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(between(config, EX_START, EX_END, 'RRV8.excluded') + EX_END, sandbox);
  vm.runInContext(between(home, BAND_START, BAND_END, '_analystModelBandHtml') + '\nglobalThis.__band = _analystModelBandHtml;', sandbox);
  const X = sandbox.window.RRV8.excluded;
  // Two classes, three slices: NS40 / 0 holds value, NS40 / T and SUPP / P hold some too.
  const rows = [
    { CompanyNumber: '90001', GLClass: 'NS40', StockingType: '0', ShortItem: '1', Branch: 'MFG01', Amount: 100 },
    { CompanyNumber: '90001', GLClass: 'NS40', StockingType: '0', ShortItem: '1', Branch: 'MFG01', Amount: 50 },
    { CompanyNumber: '90001', GLClass: 'NS40', StockingType: 'T', ShortItem: '2', Branch: 'MFG01', Amount: 0 },
    { CompanyNumber: '90001', GLClass: 'SUPP', StockingType: 'P', ShortItem: '3', Branch: 'MFG01', Amount: 25 }
  ];
  const sl = X.slices(rows, '90001');
  const map = {};
  for (const [k, status] of Object.entries(reviews)) { const [gl, st] = k.split('/'); map[X.sliceKey('90001', gl, st)] = { status }; }
  const p = verdict === 'none' ? { classes: 0, openClasses: 0, openCodes: [], totalAmt: 0, openAmt: 0 } : X.progress(sl, map);
  const html = sandbox.__band('90001', [{ glclass: 'IN30', acct: '5000.140000', descr: 'Inventory', doctype: 'IA' }], p, 'USD');
  const line = (html.match(/data-band-line>([\s\S]*?)<\/span>/) || [])[1] || '';
  return { open: p.openClasses, all: !!p.allReviewed, tick: /alh-cleared-tick/.test(html), warn: /alh-item-warn/.test(html),
           line: line.replace(/<[^>]+>/g, '') };
}

let failures = 0, reds = [];
function check(name, ok, detail) {
  if (!ok) { failures++; reds.push(name.slice(0, 2)); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name + (ok ? '' : '   ' + JSON.stringify(detail)));
}

function suite(config, home, label) {
  failures = 0; reds = [];
  console.log(label);
  const g1 = run(config, home, { 'NS40/0': 'Intended', 'NS40/T': 'Fixed', 'SUPP/P': 'intended' });
  check('G1 all Intended or Fixed: nothing open, the band is green (tick) and still names the value outside',
    g1.open === 0 && g1.all && g1.tick && !g1.warn && /All 2 excluded GL classes reviewed and accepted/.test(g1.line)
    && /\$175\.00 remains outside reconciliation/.test(g1.line), g1);
  const g2 = run(config, home, { 'NS40/0': 'Intended', 'NS40/T': 'Needs review', 'SUPP/P': 'Fixed' });
  check('G2 one slice "Needs review": its class is open, the band warns and names NS40, no tick',
    g2.open === 1 && !g2.all && !g2.tick && g2.warn && /1 GL class excluded/.test(g2.line) && /NS40/.test(g2.line), g2);
  const g3 = run(config, home, { 'NS40/0': 'Intended', 'SUPP/P': 'Fixed' });
  check('G3 one slice with no verdict: the same, no tick', g3.open === 1 && !g3.tick && g3.warn, g3);
  const g4 = run(config, home, {}, 'none');
  check('G4 no excluded class: the tick, "All GL classes accounted for"', g4.tick && /All GL classes accounted for/.test(g4.line), g4);
  return reds.slice();
}

const shipped = suite(CONFIG, HOME, 'shipped');
const total = failures;

function arm(name, which, from, to, want) {
  const src = which === 'home' ? HOME : CONFIG;
  const m = src.replace(from, to);
  if (m === src) { console.log('ARM ' + name + ': HARNESS BROKEN, substitution missed'); process.exit(1); }
  const r = which === 'home' ? suite(CONFIG, m, 'ARM ' + name) : suite(m, HOME, 'ARM ' + name);
  const ok = JSON.stringify(r) === JSON.stringify(want);
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ARM ' + name + ' reddens ' + want.join(',') + (ok ? '' : ' (got ' + r.join(',') + ')'));
  return ok;
}
const a1 = arm('settled stays plain (before UI-275)', 'home', "      state = 'ok';\n      summary = 'All '", "      summary = 'All '", ['G1']);
const a2 = arm('any status counts as reviewed (before UI-275)', 'config',
  "SETTLED[String(rev.status || '').trim().toLowerCase()]", "String(rev.status || '').trim()", ['G2']);

const bad = total + (a1 ? 0 : 1) + (a2 ? 0 : 1);
console.log(bad ? '\nFAILED (' + bad + ')' : '\nall passed');
process.exit(bad ? 1 : 0);
