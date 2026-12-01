/* test-dmaais-verdict.js -- behaviour test for UI-237: no V8 page promises a model sign-off nothing can do.
 *
 *   node Tools/test-dmaais-verdict.js
 *
 * WHY THIS EXISTS. accounting-dmaais.html rendered "Not yet approved - sign off" and "Model changed since
 * approval - re-approve" as links to accounting-model-review.html. That page has no sign-off control and no
 * page in RRV8 posts the approval, so both links sent the analyst to do something nothing lets them do
 * (UI-109). Owner ruling 2026-10-26: "Reword, no action".
 *
 * The DMAAIs page itself was RETIRED on 2026-12-01 (owner: "We can retire that page"), and with it the
 * renderModelVerdict cases this test used to run (V1-V4 and their two mutation arms). What is left still
 * matters on the pages that remain, so it stays:
 *
 *   V5  no RRV8 page links model-review with sign-off / re-approve wording
 *   V6  the model-review header no longer carries the OPEN CONTRADICTION note, and records the ruling
 *   V7  no RRV8 page promises a re-approval in text (home.html's audit entry for the same approval did)
 *   V8  accounting-dmaais.html stays retired: the file is gone and no RRV8 page or script links it
 *
 * MUTATION CONTROLS: a sign-off link, a re-approval promise and a link to the retired page are each put into
 * a copy of home.html, and each must redden exactly its own case.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const review = read('RRV8/accounting-model-review.html');

let failures = 0, reds = [];
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failures++; reds.push(name.slice(0, 2)); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name + (ok ? '' : '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)));
}

/** files: { name -> text } for every RRV8 .html/.js page. */
function runCases(files) {
  reds = [];
  const names = Object.keys(files);
  const chores = [], promises = [], links = [];
  for (const f of names) {
    const t = files[f];
    const re = /href="accounting-model-review\.html[^"]*"[^>]*>([^<]*)</g;
    let mm;
    while ((mm = re.exec(t))) if (/sign[ -]?off|re-?approve|approve/i.test(mm[1])) chores.push(f + ': ' + mm[1]);
    for (const p of ['re-approval needed', 'needs re-approval']) if (t.indexOf(p) >= 0) promises.push(f + ': ' + p);
    if (/(href=|location\.href\s*=|['"])accounting-dmaais\.html/.test(t)) links.push(f);
  }
  check('V5 no RRV8 page links model-review as a sign-off chore (' + names.length + ' files read)', chores, []);
  check('V7 no RRV8 page promises a re-approval (audit entry included)', promises, []);
  check('V8 no RRV8 page links the retired DMAAIs page', links, []);
  return reds;
}

const rrv8 = fs.readdirSync(path.join(ROOT, 'RRV8')).filter((f) => /\.(html|js)$/.test(f));
const files = {};
for (const f of rrv8) files[f] = read('RRV8/' + f);
if (!files['home.html']) { console.log('HARNESS BROKEN: home.html not read'); process.exit(1); }

console.log('shipped RRV8');
runCases(files);
check('V8 RRV8/accounting-dmaais.html is gone', fs.existsSync(path.join(ROOT, 'RRV8', 'accounting-dmaais.html')), false);
check('V6 model-review header: no OPEN CONTRADICTION, names the ruling',
  [/OPEN CONTRADICTION/.test(review), /UI-237/.test(review) && /Reword, no action/.test(review)], [false, true]);
const shippedFailures = failures;

const ARMS = [
  ['V5', '<a href="accounting-model-review.html">Sign off the model</a>'],
  ['V7', '<p>Model changed: re-approval needed</p>'],
  ['V8', '<a href="accounting-dmaais.html?tab=model">DMAAIs</a>'],
];
let armFailures = 0;
for (const [want, inject] of ARMS) {
  const mutant = Object.assign({}, files, { 'home.html': files['home.html'] + '\n' + inject + '\n' });
  const saved = failures;
  console.log('\nmutation arm: ' + inject);
  const got = runCases(mutant);
  failures = saved;
  const ok = got.length === 1 && got[0] === want;
  if (!ok) armFailures++;
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  arm reddened ' + (got.join(',') || 'nothing') + '; needed ' + want + ' only');
}

const total = shippedFailures + armFailures;
console.log('\nRESULT: ' + (total === 0 ? 'all passed' : total + ' failed'));
process.exit(total === 0 ? 0 : 1);
