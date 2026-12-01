/* test-multiple-costs-check.js -- behaviour test for the Analyst view's Multiple Costs check.
 *
 *   node Tools/test-multiple-costs-check.js
 *
 * WHAT IT GUARDS (owner 2026-12-01: "Add multiple costs check to Analyst view ... label it multiple costs
 * instead of duplicate costs so IT is not confused"). v_integrity6_duplicate_costs lists items where more than
 * one F4105 cost method carries COCSIN = 'I'. usp6_002_set_up re-flags those rows to 'D', and the item is then
 * valued at zero in the perpetual (measured 2026-12-01 on Scratch, rolled back: 800.00 -> 0.00). The run
 * succeeds, so this check is the only thing on the Analyst view that says why the balance is short.
 *
 * Four things can break and nothing else would fail:
 *   1. The check drops out of the Data Health gather (someone tidies the Promise.all).
 *   2. The item count collapses: the view names its branch column Branch, not BranchPlant, and
 *      RRV8.integrityCount keyed only on BranchPlant, so one item at two branches counted as ONE.
 *      This assertion has a CONTROL: it is re-run against the pre-fix line and must fail there.
 *   3. The wording slides back to "duplicate costs", the word the owner ruled out.
 *   4. A failed fetch or an empty view paints the wrong state.
 *
 * SOURCE IS NOT RETYPED. INTG_REPORTS, _analystIntegrityCheck and _analystGatherHealth are sliced out of the
 * shipping home.html, and RRV8.integrityCount out of the shipping config.js, then driven with fixture rows in
 * the view's own shape. Only the network (_intgFetch) and the two non-integrity checks are stubbed.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HOME = path.join(__dirname, '..', 'RRV8', 'home.html');
const CONFIG = path.join(__dirname, '..', 'RRV8', 'config.js');
const html = require('./page-source').readPage(HOME, { raw: true });
const configJs = fs.readFileSync(CONFIG, 'utf8');

let failures = 0;
function check(name, got, want) {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g === w) { console.log('  ok   ' + name); return; }
    failures++;
    console.log('  FAIL ' + name + '\n         got  ' + g + '\n         want ' + w);
}
function truthy(name, cond, detail) {
    if (cond) { console.log('  ok   ' + name); return; }
    failures++;
    console.log('  FAIL ' + name + (detail ? '\n         ' + detail : ''));
}

/* ---- slicing (brace-matched, string- and comment-aware) ------------------- */
function sliceBlock(src, startIdx) {
    let depth = 0;
    for (let i = src.indexOf('{', startIdx); i < src.length; i++) {
        const c = src[i], n = src[i + 1];
        if (c === '/' && n === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
        if (c === '/' && n === '*') { i = src.indexOf('*/', i) + 1; continue; }
        if (c === '"' || c === "'" || c === '`') {
            const q = c;
            for (i++; i < src.length; i++) {
                if (src[i] === '\\') { i++; continue; }
                if (src[i] === q) break;
            }
            continue;
        }
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) return src.slice(startIdx, i + 1); }
    }
    throw new Error('unbalanced block from index ' + startIdx);
}
function extractFn(name) {
    const at = html.indexOf('\n  function ' + name + '(');
    if (at < 0) throw new Error('function ' + name + ' not found in home.html');
    return sliceBlock(html, at + 1);
}
function extractVar(src, decl, label) {
    const at = src.indexOf(decl);
    if (at < 0) throw new Error(decl + ' not found in ' + label);
    return sliceBlock(src, at) + ';';
}

/* ---- fixture: the view's shape ---------------------------------------------
 * Item 4001 has methods 02 and 07 both flagged at BR100 (the Scratch experiment's shape). Item 4002 has the same
 * at TWO branches, so the right count is three items (4001@BR100, 4002@BR100, 4002@BR200) across six rows. */
function row(item, branch, method, cost) {
    return { CompanyNumber: '90001', ShortItem: item, ItemNumber: 'ITEM-' + item, Branch: branch,
             Location: '', Lot: '', Method: method, Cost: cost };
}
const ROWS = [
    row(4001, 'BR100', '02', 800), row(4001, 'BR100', '07', 1.2345),
    row(4002, 'BR100', '02', 10),  row(4002, 'BR100', '07', 11),
    row(4002, 'BR200', '02', 10),  row(4002, 'BR200', '07', 11),
];

/* ---- sandbox ---------------------------------------------------------------- */
const COUNT_DECL = 'window.RRV8.integrityCount = function (rows) {';
const countSrc = extractVar(configJs, COUNT_DECL, 'config.js');

function makeSandbox(countSource, fetchRows) {
    const sb = { console: { log() {}, warn() {}, error() {} }, Promise: Promise };
    sb.window = sb; sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext('window.RRV8 = {};\n' + countSource, sb, { filename: 'config.js:integrityCount' });
    sb.RRV8 = sb.window.RRV8;
    sb.esc = function (s) {
        return String(s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; });
    };
    sb._recsummaryLevel = function () { return 'full'; };
    sb._intgFetch = function (rep) { return fetchRows(rep); };
    sb._analystHealthKey = function () { return 'k'; };
    sb._analystHealthCache = { key: null, promise: null };
    sb._analystRollForwardCheck = function () { return Promise.resolve({ id: 'rf', prio: 1, state: 'clean', title: 'Roll forward' }); };
    sb._analystModelCheck = function () { return Promise.resolve({ id: 'model', prio: 2, state: 'clean', title: 'Model DMAAI' }); };
    vm.runInContext(extractVar(html, 'var INTG_REPORTS = {', 'home.html') + '\n'
        + extractFn('_analystIntegrityCheck') + '\n' + extractFn('_analystGatherHealth'), sb, { filename: 'home.html:analyst-health' });
    return sb;
}
const byView = function (rows) { return function (rep) { return Promise.resolve(rep.view === 'v_integrity6_duplicate_costs' ? rows : []); }; };

(async function main() {
    console.log('Multiple Costs check (Analyst view, Data Health)');

    const sb = makeSandbox(countSrc, byView(ROWS));
    const rep = vm.runInContext('INTG_REPORTS.multicost', sb);
    check('the check reads v_integrity6_duplicate_costs', rep && rep.view, 'v_integrity6_duplicate_costs');
    check('it is titled Multiple Costs', rep && rep.title, 'Multiple Costs');

    // 2. the count, with its control
    check('items are counted item x branch, from the Branch column', sb.RRV8.integrityCount(ROWS), { rows: 6, items: 3 });
    const PRE_FIX = 'var br = r.BranchPlant == null ? r.branchplant : r.BranchPlant;';
    const fixedLine = countSrc.split('\n').find(function (l) { return /var br = /.test(l); });
    truthy('control: the fixed line is present to mutate', !!fixedLine);
    const mutant = makeSandbox(countSrc.replace(fixedLine, '    ' + PRE_FIX), byView(ROWS));
    check('control: the pre-fix line counts one item at two branches as one', mutant.RRV8.integrityCount(ROWS).items, 2);

    // 1. it is in the gather, and it is detected
    const gathered = await sb._analystGatherHealth({}, '90001');
    const mc = gathered.checks.find(function (c) { return c && c.id === 'multicost'; });
    truthy('the Data Health gather runs the Multiple Costs check', !!mc);
    check('with rows it is detected', mc && mc.state, 'attention');
    truthy('it is in the detected list the alert colour reads', gathered.detected.some(function (c) { return c.id === 'multicost'; }));

    // 3. the wording
    truthy('the row says how many items, across how many rows', mc && /3 items flagged across 6 rows/.test(mc.detailHtml), mc && mc.detailHtml);
    truthy('the row says they are valued at zero', mc && /valued at zero/.test(mc.detailHtml), mc && mc.detailHtml);
    truthy('the AI fact names the flag and the JDE program', mc && /COCSIN = I/.test(mc.factDetail) && /P4105/.test(mc.factDetail), mc && mc.factDetail);
    truthy('nothing says "duplicate cost"', mc && !/duplicate cost/i.test(mc.detailHtml + ' ' + mc.factDetail + ' ' + mc.title));
    truthy('the View button opens this report', mc && /data-intg-view="multicost"/.test(mc.actionHtml), mc && mc.actionHtml);
    check('the rows ride the result for the View modal', mc && mc.rows && mc.rows.length, 6);

    // 4. empty and failed reads
    const clean = await makeSandbox(countSrc, byView([]))._analystIntegrityCheck({}, 'multicost', 'Multiple Costs', '90001', 4);
    check('an empty view is clean', clean.state, 'clean');
    const down = await makeSandbox(countSrc, function () { return Promise.reject(new Error('503')); })
        ._analystIntegrityCheck({}, 'multicost', 'Multiple Costs', '90001', 4);
    truthy('a failed read says it could not check, never clean', down.state !== 'clean' && /Couldn/.test(down.detailHtml), JSON.stringify(down));

    console.log(failures ? ('\n' + failures + ' FAILED') : '\nall passed');
    process.exit(failures ? 1 : 0);
})().catch(function (e) { console.error('FAIL ' + (e && e.stack ? e.stack : e)); process.exit(1); });
