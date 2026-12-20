/* test-ai-or-view-btn.js -- behaviour test for the shared destination control on Home, aiOrViewBtn().
 *
 *   node Tools/test-ai-or-view-btn.js
 *
 * WHY THIS EXISTS. The Transaction Variance card heads and the Data Health bands open their destination pages
 * through one producer, so one journey has one name. Until UI-284 it drew a sparkle "AI" when AI was on, naming the
 * AI reading waiting at the destination. Those readings are the AI panel's questions now, so the control says
 * "View" at every tier, and the walkthrough rail links to the page through the data-band-open attribute it carries.
 *
 * THE INVARIANT THAT MATTERS MOST is C3: the href is exactly the one passed in. The band rows have no other route to
 * their pages.
 *
 * WHAT THIS ASSERTS. The shipped source is EXTRACTED from home.html and run.
 *
 *   C1  band shape -> .alh-act.ghost, "View", no sparkle, at every tier
 *   C2  pill shape -> .txv-aibtn.is-plain, "View", no sparkle, at every tier
 *   C3  the href is the one passed in, both shapes
 *   C4  title and aria-label carry the SAME sentence, "Open <subject>", and never name an AI view
 *   C5  the subject is escaped before it reaches title/aria-label
 *   C6  it carries data-band-open, which the rail's card reads
 *   C7  it reads no AI state at all: the same markup with RRAI absent, throwing, off or full
 *
 * THREE MUTATION CONTROLS at the end, each naming what must go red and what must stay green.
 */
'use strict';
const fs   = require('fs');
const path = require('path');
const vm   = require('vm');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'RRV8', 'home.html'), 'utf8');

let failures = 0;
let reds = [];
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failures++; reds.push(name.slice(0, 2)); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name +
              (ok ? '' : '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)));
  return ok;
}

const START = '  function aiOrViewBtn(href, o) {';
const END   = '\n  function loadAiPlan() {';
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
const SOURCE = html.slice(html.indexOf(START), html.indexOf(END, html.indexOf(START)));

function build(href, opts, rrai, source) {
  let RRAI;
  if (rrai === 'absent')      RRAI = undefined;
  else if (rrai === 'throws') RRAI = { get: function () { throw new Error('boom'); } };
  else                        RRAI = { get: function () { return rrai; } };
  const sandbox = {
    esc: function (s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    window: { RRAI: RRAI }, RRAI: RRAI, console: console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source + '\nglobalThis.__btn = aiOrViewBtn;', sandbox);
  return sandbox.__btn(href, opts);
}
function attr(h, name) {
  const m = new RegExp(' ' + name + '="([^"]*)"').exec(h);
  return m ? m[1] : null;
}
const HREF = 'inventory-account-rollforward.html?company=90001%20%26%20co';

function suite(source, label) {
  failures = 0; reds = [];
  console.log(label + '\n');
  const band = build(HREF, { subject: 'the account roll-forward' }, 'full', source);
  const pill = build(HREF, { pill: true, subject: 'the analysis' }, 'full', source);

  check('C1 band class is alh-act ghost', attr(band, 'class'), 'alh-act ghost');
  check('C1 band says View, no sparkle, no AI label', [/>View </.test(band), /<svg/.test(band), />AI</.test(band)], [true, false, false]);
  check('C2 pill class is txv-aibtn is-plain', attr(pill, 'class'), 'txv-aibtn is-plain');
  check('C2 pill says View, no sparkle, no AI label', [/>View </.test(pill), /<svg/.test(pill), />AI</.test(pill)], [true, false, false]);
  check('C3 band href is the one passed in', attr(band, 'href'), HREF);
  check('C3 pill href is the one passed in', attr(pill, 'href'), HREF);
  check('C4 title and aria-label agree', attr(band, 'title'), attr(band, 'aria-label'));
  check('C4 the sentence is "Open <subject>" and names no AI', [attr(band, 'title'), /AI/.test(attr(band, 'title') || '')], ['Open the account roll-forward', false]);
  check('C4 no subject reads "Open this view"', attr(build(HREF, {}, 'full', source), 'title'), 'Open this view');
  const quoted = build(HREF, { subject: 'the "quoted" <view>' }, 'full', source);
  check('C5 the quote and the angle brackets are escaped', attr(quoted, 'title'), 'Open the &quot;quoted&quot; &lt;view&gt;');
  check('C6 carries data-band-open', / data-band-open[ >]/.test(band) && / data-band-open[ >]/.test(pill), true);
  const shapes = ['absent', 'throws', 'off', 'full'].map(function (r) { return build(HREF, { subject: 'x' }, r, source); });
  check('C7 the same markup whatever RRAI says', shapes.every(function (h) { return h === shapes[0]; }), true);
  return { failures: failures, reds: reds.slice() };
}

(function () {
  const real = suite(SOURCE, 'Destination control -- behaviour of the SHIPPED aiOrViewBtn()');
  console.log('\n  ' + (real.failures ? real.failures + ' FAILED' : 'all green') + '\n');
  const mutations = [
    { name: 'M1 bring the AI shape back when AI is on',
      from: "var cls  = o.pill ? 'txv-aibtn is-plain' : 'alh-act ghost';",
      to:   "var cls  = (function () { try { return window.RRAI && RRAI.get('explain') !== 'off'; } catch (_) { return true; } })() ? (o.pill ? 'txv-aibtn' : 'alh-act ai') : (o.pill ? 'txv-aibtn is-plain' : 'alh-act ghost');",
      mustRedden: ['C1', 'C2', 'C7'], mustStayGreen: ['C3', 'C4', 'C5', 'C6'] },
    { name: 'M2 drop the escaper on the description',
      from: "+ ' title=\"' + esc(desc) + '\" aria-label=\"' + esc(desc) + '\">'",
      to:   "+ ' title=\"' + desc + '\" aria-label=\"' + desc + '\">'",
      mustRedden: ['C5'], mustStayGreen: ['C1', 'C2', 'C3', 'C4', 'C6', 'C7'] },
    { name: 'M3 drop the rail hook',
      from: " data-band-open'", to: "'",
      mustRedden: ['C6'], mustStayGreen: ['C1', 'C2', 'C3', 'C4', 'C5', 'C7'] }
  ];
  let controlFailures = 0;
  for (const m of mutations) {
    if (occurrences(SOURCE, m.from) !== 1) {
      console.log('CONTROL BROKEN: ' + m.name + ' -- target appears ' + occurrences(SOURCE, m.from) + ' times, expected 1');
      controlFailures++; continue;
    }
    const r = suite(SOURCE.replace(m.from, m.to), '--- MUTATION ' + m.name + ' ---');
    const red = new Set(r.reds);
    const missed = m.mustRedden.filter(function (c) { return !red.has(c); });
    const bonus = m.mustStayGreen.filter(function (c) { return red.has(c); });
    if (missed.length) { console.log('\n  CONTROL FAILED: ' + m.name + ' -- did NOT go red: ' + missed.join(', ')); controlFailures++; }
    if (bonus.length) { console.log('\n  CONTROL FAILED: ' + m.name + ' -- went red but should not: ' + bonus.join(', ')); controlFailures++; }
    if (!missed.length && !bonus.length) console.log('\n  control ok -- reddened exactly ' + m.mustRedden.join(', ') + '\n');
  }
  const bad = real.failures + controlFailures;
  console.log(bad ? '\nRESULT: ' + bad + ' problem(s)\n' : '\nRESULT: all assertions and all 3 mutation controls pass\n');
  process.exit(bad ? 1 : 0);
})();
