/* test-ui274-verdict-dropdown.js -- behaviour test for UI-274: the Model DMAAI Review's verdict dropdown.
 *
 *   node Tools/test-ui274-verdict-dropdown.js
 *
 * Owner 2026-12-15, on Demo1: setting NS40 / P to Intended reported an error though the save had landed (the agent log
 * has every save 200) and the dropdown did not turn green; setting it back to "—" failed "HTTP 400", because the agent
 * takes only Intended, Needs review and Fixed. Ruling: "Remove the — option once a verdict exists."
 *
 * The shipped page code is EXTRACTED from RRV8/accounting-model-review.html and run: the excluded table's renderer (with
 * the shipped RRV8.excluded block from config.js) and the dropdown's change handler (with the save and redraw stubbed).
 *
 *   D1  a slice with no verdict offers "—", selected
 *   D2  a slice with a verdict does not offer "—"; its own verdict is selected and the other two remain
 *   H1  a refused save redraws (the dropdown goes back to what is saved) and says "Could not save" with the reason
 *   H2  a save that lands and then fails to redraw says the verdict WAS saved, never "Could not save"
 *   H3  a save that lands and redraws says nothing
 *
 * MUTATION CONTROLS: (a) "—" on every row, as before UI-274, reddens D2 only; (b) the handler as before UI-274 (one
 * catch over save and redraw) reddens H1 and H2.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const CONFIG = read('RRV8/config.js');
const PAGE = read('RRV8/accounting-model-review.html');

function between(src, start, end, label, keepEnd) {
  const i = src.indexOf(start), j = src.indexOf(end, i);
  if (i < 0 || j < 0 || src.indexOf(start, i + 1) >= 0) { console.log('HARNESS BROKEN: ' + label); process.exit(1); }
  return src.slice(i, keepEnd ? j + end.length : j);
}
const EX = between(CONFIG, "(function () {\n  'use strict';\n  // Field access is case-tolerant", '\n})();', 'RRV8.excluded', true);
function line(src, start) { return between(src, start, '\n', start); }

function render(page, reviews) {
  const sb = { window: { RRV8: {} }, console };
  sb.RRV8 = sb.window.RRV8;
  vm.createContext(sb);
  vm.runInContext(EX, sb);
  const body = between(page, '  var _r3Groups = [];', '  function renderBaseline', 'renderExcluded')
    + line(page, '  function esc(s) {') + '\n'
    + line(page, '  function fmtMoney(v) {') + '\n'
    + between(page, '  function fmtNum(v, dp) {', '\n  }\n', 'fmtNum', true)
    + 'function _exclProgress() { return RRV8.excluded.progress(_r3Groups, _r3Reviews); }\n'
    + 'var _r3Reviews = {};\nglobalThis.__render = function (rows, revs) { _r3Reviews = revs; var c = { innerHTML: "" }; '
    + 'renderExcluded(c, rows, "none"); return { html: c.innerHTML, key: RRV8.excluded.sliceKey }; };';
  sb.globalThis = sb;
  vm.runInContext(body, sb);
  const rows = [
    { CompanyNumber: '90001', GLClass: 'NS40', StockingType: 'P', ShortItem: '1', Branch: 'MFG01', Amount: 10 },
    { CompanyNumber: '90001', GLClass: 'SUPP', StockingType: 'P', ShortItem: '2', Branch: 'MFG01', Amount: 20 }
  ];
  const k = (gl) => sb.window.RRV8.excluded.sliceKey('90001', gl, 'P');
  const revs = {};
  for (const [gl, st] of Object.entries(reviews)) revs[k(gl)] = { status: st };
  const out = sb.__render(rows, revs).html;
  const sel = (gl) => {
    const m = out.match(new RegExp('<select[^>]*data-xd-status="' + k(gl).replace(/\u0001/g, '\u0001') + '"[^>]*>([\\s\\S]*?)</select>'));
    const opts = m ? [...m[1].matchAll(/<option value="([^"]*)"( selected)?>/g)].map((x) => x[1] + (x[2] ? '*' : '')) : null;
    return opts;
  };
  return { ns40: sel('NS40'), supp: sel('SUPP') };
}

const HSTART = "      exCard.addEventListener('change', function (e) {";
const HEND = "\n      exCard.addEventListener('click', function (e) {";
async function handler(page, saveOk, redrawThrows) {
  const alerts = [];
  let redraws = 0, listener = null;
  const sel = { disabled: false, value: 'Intended', getAttribute: () => 'k1', closest: () => sel };
  const sb = {
    console, _r3Groups: [{ key: 'k1' }], alert: (m) => alerts.push(m),
    exCard: { addEventListener: (t, fn) => { if (t === 'change') listener = fn; } },
    saveExcludedReview: () => (saveOk ? Promise.resolve() : Promise.reject(new Error('status must be one of: Intended, Needs review, Fixed'))),
    renderR3: () => { redraws++; if (redrawThrows) throw new Error('boom'); }
  };
  vm.createContext(sb);
  vm.runInContext(between(page, HSTART, HEND, 'change handler'), sb);
  listener({ target: sel });
  await new Promise((r) => setTimeout(r, 0));
  return { alerts, redraws };
}

let failures = 0, reds = [];
function check(name, ok, detail) {
  if (!ok) { failures++; reds.push(name.slice(0, 2)); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name + (ok ? '' : '   ' + JSON.stringify(detail)));
}

async function suite(page, label) {
  failures = 0; reds = [];
  console.log(label);
  const r = render(page, { SUPP: 'Intended' });
  check('D1 a slice with no verdict offers "—", selected',
    JSON.stringify(r.ns40) === JSON.stringify(['*', 'Intended', 'Needs review', 'Fixed'].map((v, i) => i === 0 ? '*' : v)), r.ns40);
  check('D2 a slice with a verdict has no "—"; its verdict selected, the other two offered',
    JSON.stringify(r.supp) === JSON.stringify(['Intended*', 'Needs review', 'Fixed']), r.supp);
  const h1 = await handler(page, false, false);
  check('H1 a refused save redraws and says "Could not save" with the reason',
    h1.redraws === 1 && h1.alerts.length === 1 && /^Could not save that verdict — status must be one of/.test(h1.alerts[0]), h1);
  const h2 = await handler(page, true, true);
  check('H2 a landed save whose redraw fails says it WAS saved, not "Could not save"',
    h2.alerts.length === 1 && /^Your verdict was saved/.test(h2.alerts[0]) && !/Could not save/.test(h2.alerts[0]), h2);
  const h3 = await handler(page, true, false);
  check('H3 a landed save that redraws says nothing', h3.redraws === 1 && h3.alerts.length === 0, h3);
  return reds.slice();
}

async function arm(name, from, to, want) {
  const m = PAGE.replace(from, to);
  if (m === PAGE) { console.log('ARM ' + name + ': HARNESS BROKEN, substitution missed'); process.exit(1); }
  const r = await suite(m, 'ARM ' + name);
  const ok = JSON.stringify(r) === JSON.stringify(want);
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ARM ' + name + ' reddens ' + want.join(',') + (ok ? '' : ' (got ' + r.join(',') + ')'));
  return ok;
}

(async () => {
  await suite(PAGE, 'shipped');
  const total = failures;
  const NEW_DASH = "+   (status === '' ? '<option value=\"\" selected>&mdash;</option>' : '')";
  const OLD_DASH = "+   '<option value=\"\"' + (status === '' ? ' selected' : '') + '>&mdash;</option>'";
  const a1 = await arm('"—" on every row (before UI-274)', NEW_DASH, OLD_DASH, ['D2']);
  const NEW_H = between(PAGE, '        saveExcludedReview(g, sel.value).then(function () {', '\n      });\n      exCard.addEventListener(\'click\'', 'new handler');
  const OLD_H = "        saveExcludedReview(g, sel.value).then(function () { renderR3(); }).catch(function (err) {\n"
    + "          sel.disabled = false;\n          alert('Could not save that verdict — ' + ((err && err.message) || 'try again.'));\n        });";
  const a2 = await arm('one catch over save and redraw (before UI-274)', NEW_H, OLD_H, ['H1', 'H2']);
  const bad = total + (a1 ? 0 : 1) + (a2 ? 0 : 1);
  console.log(bad ? '\nFAILED (' + bad + ')' : '\nall passed');
  process.exit(bad ? 1 : 0);
})();
