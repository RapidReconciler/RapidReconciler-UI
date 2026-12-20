/* test-ui281-optimizer-no-ai.js -- the Residual Optimizer is a computed tool for every customer (UI-281).
 *
 *   node Tools/test-ui281-optimizer-no-ai.js
 *
 * WHAT IS UNDER TEST. Home's On Hand grid (#perpOptBtn) and As Of (#fp-opt-btn) each have a Residual Optimizer that
 * finds the natural break in the zero-quantity "rounding dust" and hides the rows below it. That cutoff is
 * arithmetic. Both pages then sent it to the AI to confirm and explain, and Home disabled the button outright when AI
 * was Off, so a customer without AI lost a tool that needs none. The owner removed the AI from it on 2026-12-19
 * (plan docs/plans/v8-ai-launcher.md, "On Hand, Residual optimizer"); asking the AI about the cutoff moves to the
 * AI panel. The real functions are sliced out of the pages and run with an AI spy in reach and the AI level Off.
 *
 *   H1  Home: with AI Off, the optimizer applies the natural-break cutoff and says what it hid
 *   H2  Home: it calls no AI, at any level
 *   A1  As Of: the same, with its own natural-break target and note
 *   A2  As Of: it calls no AI, at any level
 *   M1  markup: neither button carries the AI sparkle or says "Let AI", and Home's never disables on the AI level
 *
 * MUTATION CONTROL: Home's optimizer with the old "AI Off returns before the note" line put back must turn H1 red.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const HOME = fs.readFileSync(path.join(ROOT, 'RRV8', 'home.html'), 'utf8').replace(/\r\n/g, '\n');
const ASOF = fs.readFileSync(path.join(ROOT, 'RRV8', 'inventory-asof.html'), 'utf8').replace(/\r\n/g, '\n');

// Brace-matched, comment- and string-aware (the slicer test-asof-typed-trend.js uses).
function sliceBlock(src, startIdx) {
  let depth = 0;
  for (let i = src.indexOf('{', startIdx); i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && n === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      for (i++; i < src.length; i++) { if (src[i] === '\\') { i++; continue; } if (src[i] === q) break; }
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(startIdx, i + 1); }
  }
  throw new Error('unbalanced block from index ' + startIdx);
}
function fn(src, name, file) {
  const at = src.indexOf('\n  function ' + name + '(');
  if (at < 0 || src.indexOf('\n  function ' + name + '(', at + 1) >= 0) {
    console.log('HARNESS BROKEN: ' + name + '() is not in ' + file + ' exactly once'); process.exit(1);
  }
  return sliceBlock(src, at + 1);
}

// Six dust rows: 0.01, 0.02, 0.03, then a jump to 4.00, 4.10, 4.20; plus one row with quantity.
const AMOUNTS = [0.01, 0.02, 0.03, 4.00, 4.10, 4.20];
const ROWS = AMOUNTS.map((a) => ({ Quantity: 0, Amount: a })).concat([{ Quantity: 5, Amount: 100 }]);
const store = () => { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; };

let failures = 0, reds = [];
function check(id, name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failures++; reds.push(id); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + id + ' ' + name + (ok ? '' : '\n          got  ' + JSON.stringify(got) + '\n          want ' + JSON.stringify(want)));
}

function runHome(src, level) {
  const st = { ai: 0, notes: [] };
  const sb = {
    Math, Number, Set, String, isFinite,
    localStorage: store(),
    RRV8: { residual: { isZeroQty: (q) => Number(q) === 0 } },
    _perpRows: ROWS, _perpHideResiduals: false, _perpView: 'kept', _perpResidualTarget: 10,
    _perpRenderCount: 0,
    // The pre-UI-281 function read these; defined so the control run against main's page reaches the assertions.
    _perpOptRunning: false, _perpSyncOptBtn() {},
    _renderPerpGrid() { sb._perpRenderCount++; },
    _perpShowOptNote(msg) { st.notes.push(msg); },
    _perpMoney: (v) => '$' + (Number(v) || 0).toFixed(2),
    _recsummaryLevel: () => level,
    aiExplain() { st.ai++; return Promise.resolve({ ok: true, text: 'TARGET: 1\nWhy.' }); },
    RRAI: { showSent() {} },
    $: () => null,
  };
  vm.createContext(sb);
  vm.runInContext(['_perpResidualSet', '_perpZeroQtyAbs', '_perpOptimalTarget', '_perpOptPlainNote', 'runResidualOptimizer']
    .map((n) => fn(src, n, 'home.html')).join('\n') + '\nrunResidualOptimizer();', sb);
  return { st, sb };
}

function runAsof(src, level) {
  const st = { ai: 0, notes: [] };
  const z = AMOUNTS.slice();
  const sb = {
    Math, Number, String,
    _residualCandAbs: z, _residualStats: { count: 0 },
    _state: { hideResiduals: false, residualView: 'kept', residualTarget: 0 },
    saveResidualTarget() {}, saveHideResiduals() {},
    _fpOptRunning: false, _fpSyncOptBtn() {},   // read by the pre-UI-281 function (control run)
    RRV8: {}, window: {}, _data: null, _ensureSolo: () => '',
    renderAll() { // what the page's render does to the stats: count the dust under the target
      let cum = 0, n = 0; for (const a of z) { if (cum + a > sb._state.residualTarget) break; cum += a; n++; }
      sb._residualStats = { count: n };
    },
    _fpShowNote(msg) { st.notes.push(msg); },
    fmtMoney: (v) => '$' + (Number(v) || 0).toFixed(2),
    asofEffTier: () => level,
    _asofGate: { text() { st.ai++; return Promise.resolve('TARGET: 1\nWhy.'); } },
    ASOF_GATE_MISSING: 'missing',
    document: { getElementById: () => null },
  };
  vm.createContext(sb);
  vm.runInContext(['_fpOptimalTarget', '_fpPlainNote', 'runFpOptimizer']
    .map((n) => fn(src, n, 'inventory-asof.html')).join('\n') + '\nrunFpOptimizer();', sb);
  return { st, sb };
}

const HOME_NOTE = 'Hid 3 residual rows totaling $0.06 — zero-quantity valuations left as rounding dust. The next balance up is $4.00, a clear step to real inventory.';
const ASOF_NOTE = 'Hid 3 residual rows — zero-quantity valuations left as rounding dust. The next balance up is $4.00, a clear step to real inventory.';

function cases(home, asof) {
  let r = runHome(home, 'off');
  check('H1', 'Home, AI Off: the cutoff hides the three dust rows and the note says so',
    [r.sb._perpHideResiduals, r.st.notes], [true, [HOME_NOTE]]);
  const calls = ['off', 'grounded', 'full'].map((l) => runHome(home, l).st.ai);
  check('H2', 'Home calls no AI at Off, Basic or Full', calls, [0, 0, 0]);
  r = runAsof(asof, 'off');
  check('A1', 'As Of, AI Off: the cutoff hides the three dust rows and the note says so',
    [r.sb._state.hideResiduals, r.st.notes], [true, [ASOF_NOTE]]);
  check('A2', 'As Of calls no AI at Off, Basic or Full', ['off', 'docs', 'full'].map((l) => runAsof(asof, l).st.ai), [0, 0, 0]);
}

console.log('the Residual Optimizer as shipped:');
cases(HOME, ASOF);
const real = failures;

const homeBtn = (HOME.match(/<button type="button" class="perp-opt-btn" id="perpOptBtn"[\s\S]*?<\/button>/) || [''])[0];
const asofBtn = (ASOF.match(/<button type="button" class="fp-opt-btn" id="fp-opt-btn"[\s\S]*?<\/button>/) || [''])[0];
check('M1', 'markup: both buttons found, no sparkle, no "Let AI", and Home never disables on the AI level',
  [!!homeBtn && !!asofBtn, /spark/.test(homeBtn + asofBtn), /Let AI/.test(HOME + ASOF), /_recsummaryLevel\('drafting'\) === 'off'/.test(fn(HOME, 'runResidualOptimizer', 'home.html'))],
  [true, false, false, false]);
const markup = failures - real;

console.log('\nmutation control:');
const ANCHOR = '    _renderPerpGrid();\n    _perpShowOptNote(_perpOptPlainNote(applied, opt), true);\n  }';
if (HOME.split(ANCHOR).length !== 2) { console.log('HARNESS BROKEN: the mutation anchor is not in home.html exactly once'); process.exit(1); }
failures = 0; reds = [];
const log = console.log; console.log = () => {};
cases(HOME.replace(ANCHOR, "    _renderPerpGrid();\n    if (_recsummaryLevel('drafting') === 'off') return;\n    _perpShowOptNote(_perpOptPlainNote(applied, opt), true);\n  }"), ASOF);
console.log = log;
const armOk = reds.indexOf('H1') >= 0;
console.log('  ' + (armOk ? 'ok  ' : 'FAIL') + '  arm "AI Off returns before the note" reddens H1' + (armOk ? '' : ' (reddened: ' + reds.join(',') + ')'));

const pass = real === 0 && markup === 0 && armOk;
console.log('\n' + (pass ? 'PASS' : 'FAIL') + ' -- ' + (real + markup) + ' assertion(s) failed' + (armOk ? '' : ', the mutation control did not redden'));
process.exit(pass ? 0 : 1);
