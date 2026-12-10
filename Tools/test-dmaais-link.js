/* test-dmaais-link.js -- behaviour test: the Analyst view's Model DMAAI band carries NO "DMAAIs" link.
 *
 *   node Tools/test-dmaais-link.js
 *
 * HISTORY. UI-219 (owner ruling 2026-10-26, "Link it from the Analyst view") put a "DMAAIs ->" link on the
 * Data Health Model DMAAI band, beside the band's own AI/View button, and this test locked it in. On
 * 2026-12-01 the owner removed it ("remove the button indicated", on a screenshot of that button). This test
 * now locks in the removal, so the link cannot come back by a stale merge or a well-meant "restore".
 *
 * The page itself was then retired the same day (owner: "We can retire that page"); test-dmaais-verdict.js
 * V8 holds that no RRV8 page links it. This test keeps the band's own shape: no link, AI/View kept.
 *
 * The shipped _analystModelBandHtml is EXTRACTED from home.html and run, so this exercises the real text.
 *
 *   A1  the band with routings links nothing to accounting-dmaais.html
 *   A2  the "couldn't read the model table" band links nothing to it either
 *   A3  both keep the band's own AI/View button (the removal took only the one link)
 *
 * MUTATION CONTROL: the link put back on the band with routings must redden A1, and only A1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
// home.html is CRLF on disk; the mutant below is written with "\n", so normalise once.
const html = fs.readFileSync(path.join(ROOT, 'RRV8', 'home.html'), 'utf8').replace(/\r\n/g, '\n');

const START = '  function _analystModelBandHtml(co, routes, excl, ccy) {';
const END = '\n  // The band is fed by TWO independent reads';
function occurrences(hay, needle) {
  let n = 0, i = 0;
  for (;;) { const j = hay.indexOf(needle, i); if (j < 0) break; n++; i = j + 1; }
  return n;
}
for (const [label, anchor] of [['start', START], ['end', END]]) {
  if (occurrences(html, anchor) !== 1) {
    console.log('HARNESS BROKEN: ' + label + ' anchor appears ' + occurrences(html, anchor) + ' times, expected 1');
    process.exit(1);
  }
}
const SOURCE = html.slice(html.indexOf(START), html.indexOf(END));

let failures = 0, reds = [];
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failures++; reds.push(name.slice(0, 2)); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name + (ok ? '' : '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)));
}

function band(source, co, routes) {
  const sandbox = {
    esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
    activeDb: () => ({ n: 'RapidReconciler_Prod_V8' }),
    aiOrViewBtn: (href) => '<a class="alh-act ai" data-stub-view href="' + href + '">AI</a>',
    _ccyAmt: (ccy, v) => '$' + v,
    _bandHelpHtml: (kind) => '<button class="band-help is-icon" data-help-src="#hb-' + kind + '"></button>',   // UI-273: the band's ?
    console: console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source + '\nglobalThis.__band = _analystModelBandHtml;', sandbox);
  return sandbox.__band(co, routes, { classes: 0, openClasses: 0 }, 'USD');
}
const ROUTES = [{ glclass: 'IN30', acct: '5000.140000', descr: 'Inventory', doctype: 'IA' }];
const linksDmaais = (h) => /href="accounting-dmaais\.html/.test(h);
const hasView = (h) => /data-stub-view href="accounting-model-review\.html\?company=90001/.test(h);

function suite(source, label) {
  failures = 0; reds = [];
  console.log(label);
  const ok = band(source, '90001', ROUTES);
  const failed = band(source, '90001', null);
  check('A1 band with routings links no DMAAIs page', linksDmaais(ok), false);
  check('A2 could-not-read band links no DMAAIs page', linksDmaais(failed), false);
  check('A3 both keep the AI/View button', [hasView(ok), hasView(failed)], [true, true]);
  return failures;
}

const total = suite(SOURCE, '\nshipped source');

// UI-273 put the band's ? Help between the actions and the close, so the arm anchors on all three lines.
const FROM = "      + open\n      + _bandHelpHtml('model')   // UI-273: every band's Help\n      + '</div>'";
if (occurrences(SOURCE, FROM) !== 1) { console.log('HARNESS BROKEN: mutant anchor not found once'); process.exit(1); }
const n = suite(SOURCE.replace(FROM, "      + open\n      + '<a class=\"alh-act ghost\" href=\"accounting-dmaais.html?tab=model\">DMAAIs</a>'\n      + '</div>'"),
  '\nmutation control: the link put back on the band with routings');
const got = [...new Set(reds)].sort();
const controlOk = n > 0 && JSON.stringify(got) === JSON.stringify(['A1']);
console.log('  ' + (controlOk ? 'ok  ' : 'FAIL') + '  control reddened ' + JSON.stringify(got) + ', expected ["A1"]');

console.log('\nRESULT: ' + (total === 0 && controlOk ? 'all assertions and the mutation control pass'
  : total + ' assertion failure(s), control ' + (controlOk ? 'ok' : 'FAILED')));
process.exit(total === 0 && controlOk ? 0 : 1);
