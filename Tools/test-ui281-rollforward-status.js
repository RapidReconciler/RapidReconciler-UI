/* test-ui281-rollforward-status.js -- the Account Roll Forward page's computed status band (UI-281).
 *
 *   node Tools/test-ui281-rollforward-status.js
 *
 * WHAT IS UNDER TEST. The band at the top of inventory-account-rollforward.html was an AI brief with no fallback,
 * so a customer without AI saw only an Off sentence there, and it was the only place on the page that described a
 * variance break. It is now one computed sentence or two from RRV8.rollForward.summary, in the wording the owner
 * approved on 2026-12-19 ("Use it"; docs/plans/v8-ai-launcher.md, "Roll-forward status band: wording"). The
 * function is sliced out of the shipping page and driven with summaries of the shape config.js returns.
 *
 *   S1  intact: every row compared, nothing broken
 *   S2  not yet checkable: nothing broken, some rows never compared (one row, and several)
 *   S3  a GL break names the accounts and the rows, and says repost first, then reload
 *   S4  a variance break says there is nothing to reload, and where to go if it survives a refresh
 *   S5  both: the GL line, then "clear the GL first"; the variance sentence is not repeated
 *   S6  no rows in scope is not a clean result, and a company outside the user's access says so
 *   S7  more than 12 accounts: the first 12, then how many more
 *   P1  the page calls no AI of its own: no gate built, no explain, no RRAI level read; it loads ai-gate.js only
 *       with the AI launcher, whose panel is the one AI surface on the page (UI-283)
 *   P2  the band is painted by rfStatusText from breakSummary, and the eyebrow carries no AI sparkle
 *
 * MUTATION CONTROLS: the "both" case printing the variance sentence too must turn S5 red; dropping the account
 * cap must turn S7 red.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PAGE_PATH = path.join(__dirname, '..', 'RRV8', 'inventory-account-rollforward.html');
const PAGE = fs.readFileSync(PAGE_PATH, 'utf8').replace(/\r\n/g, '\n');

const START = '  var RF_ACCT_LIST_MAX = 12;';
const END = '\n  window.RRV8 = window.RRV8 || {};\n  window.RRV8.rfStatusText = rfStatusText;';
for (const [lab, a] of [['start', START], ['end', END]]) {
  if (PAGE.split(a).length !== 2) { console.log('HARNESS BROKEN: the ' + lab + ' anchor is not in the page exactly once'); process.exit(1); }
}
const SRC = PAGE.slice(PAGE.indexOf(START), PAGE.indexOf(END));

function load(src) {
  const sb = {};
  vm.createContext(sb);
  vm.runInContext(src + '\nglobalThis.__f = rfStatusText;', sb);
  return sb.__f;
}
const accts = (n) => Array.from({ length: n }, (_, i) => ({ co: '90001', acct: '1' + String(i + 1).padStart(2, '0') + '.1410' }));
const sum = (o) => Object.assign({ scopeRows: 10, gl: { rows: 0, accts: [] }, varc: { rows: 0, accts: [] }, unk: { rows: 0, accts: [] } }, o);

let failures = 0, reds = [];
function check(id, name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failures++; reds.push(id); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + id + ' ' + name + (ok ? '' : '\n          got  ' + JSON.stringify(got) + '\n          want ' + JSON.stringify(want)));
}

function cases(f) {
  check('S1', 'intact', f(sum({}), null),
    'The roll-forward is intact. The GL balance and the reconciliation variance both carried forward, so there’s nothing to correct.');
  check('S2', 'not yet checkable, several rows',
    f(sum({ unk: { rows: 3, accts: accts(2) } }), null),
    'Nothing that could be compared is out of balance. 3 rows on 2 accounts (101.1410, 102.1410) have no prior period to roll forward from, so they haven’t been checked yet. They’re checked once a full period of history exists.');
  check('S2', 'not yet checkable, one row',
    f(sum({ unk: { rows: 1, accts: accts(1) } }), null),
    'Nothing that could be compared is out of balance. 1 row on 1 account (101.1410) has no prior period to roll forward from, so it hasn’t been checked yet. It’s checked once a full period of history exists.');
  const GL = 'Account Balances (F0902) don’t tie to the posted Account Ledger (F0911) on 2 accounts (101.1410, 102.1410), 4 rows. Run Repost Account Balances (R099102) in JD Edwards first, then reload the GL below.';
  check('S3', 'GL break', f(sum({ gl: { rows: 4, accts: accts(2) } }), null), GL);
  check('S4', 'variance break', f(sum({ varc: { rows: 1, accts: accts(1) } }), null),
    'The reconciliation variance is off on 1 account (101.1410), 1 row. There’s nothing to reload: it clears on the next refresh. If it’s still here after a refresh, contact your IT department.');
  check('S5', 'both: the GL line, then clear the GL first',
    f(sum({ gl: { rows: 4, accts: accts(2) }, varc: { rows: 1, accts: accts(1) }, unk: { rows: 2, accts: accts(1) } }), null),
    GL + ' Clear the GL first. The repost and reload usually square the variance too.');
  check('S6', 'no rows in scope is not clean', f(sum({ scopeRows: 0 }), null),
    'RapidReconciler has no account roll-forward rows for this company, so nothing was checked. This is not a clean result.');
  check('S6', 'a company outside the user\'s access', f(sum({ scopeRows: 0 }), { param: 'company' }),
    'This page was opened for a company that isn’t in your access, so no roll-forward was read.');
  const many = f(sum({ gl: { rows: 20, accts: accts(15) } }), null);
  check('S7', 'more than 12 accounts: the first 12, then how many more',
    [/\(101\.1410, .*112\.1410, and 3 more\)/.test(many), many.indexOf('113.1410') < 0], [true, true]);
}

console.log('rfStatusText as shipped:');
cases(load(SRC));
const real = failures;

console.log('\npage wiring:');
check('P1', 'the page calls no AI of its own (the gate is loaded for the launcher only)',
  [/api\/v1\/ai\//.test(PAGE), /RRV8\.aiGate\b/.test(PAGE), /<script src="ai-gate\.js">/.test(PAGE) && !/<script defer src="ai-launcher\.js">/.test(PAGE), /RRAI\.get\(/.test(PAGE)],
  [false, false, false, false]);
check('P2', 'the band is painted by rfStatusText from breakSummary',
  /body\.textContent = rfStatusText\(breakSummary\(\), _scopeError\);/.test(PAGE), true);
check('P2', 'the eyebrow reads "Roll-forward status", no sparkle',
  [/<div class="alh-brief-eyebrow">Roll-forward status<\/div>/.test(PAGE), /alh-brief-spark/.test(PAGE)], [true, false]);
const wiring = failures - real;

console.log('\nmutation controls:');
const arms = [
  ['S5', 'the variance sentence printed beside the GL line', "    if (varN && glN) lines.push(", "    if (varN && glN && false) lines.push("],
  ['S7', 'every account listed', 'accts.slice(0, RF_ACCT_LIST_MAX)', 'accts.slice(0)'],
];
let armsOk = true;
for (const [want, what, from, to] of arms) {
  if (SRC.split(from).length !== 2) { console.log('  HARNESS BROKEN: the mutation for ' + what + ' does not apply exactly once'); process.exit(1); }
  failures = 0; reds = [];
  const log = console.log; console.log = () => {};
  cases(load(SRC.replace(from, to)));
  console.log = log;
  const ok = reds.indexOf(want) >= 0;
  armsOk = armsOk && ok;
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  arm "' + what + '" reddens ' + want + (ok ? '' : ' (reddened: ' + reds.join(',') + ')'));
}

const pass = real === 0 && wiring === 0 && armsOk;
console.log('\n' + (pass ? 'PASS' : 'FAIL') + ' -- ' + (real + wiring) + ' assertion(s) failed' + (armsOk ? '' : ', a mutation control did not redden'));
process.exit(pass ? 0 : 1);
