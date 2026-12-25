/* test-ui288-one-first-job.js -- UI-288: the analyst Home banner and the AI name the same first job.
 *
 *   node Tools/test-ui288-one-first-job.js
 *
 * Found 2026-12-23: the banner said "start with GL Class Integrity" while the AI, asked "What should I start with
 * today?", said "Start with Purchasing $42K". Owner 2026-12-25: Data Health first, then the viewed period. The
 * 2026-08-13 ruling stands: an amount from a period the reader is not viewing is never presented as today's.
 *
 * Runs the SHIPPED banner (_analystBriefLead), then the SHIPPED day read (_analystBriefRun) on what that paint kept,
 * and reads the text put on the page and the prompt and system rules handed to the model. The facts come from the
 * shipped _analystTxFacts. It cannot prove what a model answers, only that nothing it is told names another first job.
 *
 *   B1  a finding and an open variance: the banner starts with the finding
 *   B2  ...and the AI is told to start with that same finding: in its facts, its task and its system rules
 *   B3  ...the viewed period is second, and its open variance is still in the facts
 *   B4  ...and no amount from another period may go in the opening bullet
 *   B5  two findings: both surfaces take the first of the list
 *   B6  variance not read yet: the finding still leads, and the second bullet is left out rather than filled
 *   N1  no finding: the AI opens on the viewed period, as ruled 2026-08-13, and is given no START HERE
 *   N2  a check that could not run is not a finding: same as N1
 *
 * MUTATION ARMS: the task sentence back to viewed period first; the system rule back; the banner on the last finding.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HOME = fs.readFileSync(path.join(__dirname, '..', 'RRV8', 'home.html'), 'utf8').replace(/\r\n/g, '\n');

// Brace-matched and string/comment aware (the slicer of test-acct-prompt-consistency.js).
function fn(src, name) {
  const start = src.search(new RegExp('\\n[ \\t]*function ' + name + '\\('));
  if (start < 0) { console.log('HARNESS BROKEN: function ' + name + ' not found'); process.exit(1); }
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { i = src.indexOf('\n', i); continue; }
    if (c === '/' && n === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  console.log('HARNESS BROKEN: function ' + name + ' is unbalanced'); process.exit(1);
}

const VIEWED = '2026-02-28', OTHER = '2026-01-31';
const TX = {
  warm: true, n: 5, curPeriods: [OTHER, VIEWED], rankedAll: ['Purchasing'], top: 'Purchasing',
  byMod: { Purchasing: { current: 118000, recur: 2, curBy: [{ period: OTHER, amt: 76000 }, { period: VIEWED, amt: 42000 }] } },
};
const GL = { id: 'glclass', state: 'attention', factTitle: 'GL Class Integrity', factDetail: '12 items carry a split GL class' };
const RF = { id: 'rollforward', state: 'detected', factTitle: 'Account roll forward', factDetail: 'Jan 31, 2026 is off by $9,000' };
const UNRUN = { id: 'uom', state: 'open', factTitle: 'UOM Conversion', factDetail: 'the check could not be run' };

/** Paint the banner for these findings, then ask the day read. Returns what each surface was given. */
async function surfaces(src, h, tx) {
  const body = { innerHTML: '', classList: { remove() {} } };
  let sent = null;
  const sb = {
    window: {}, console, Promise, _analystBriefLast: null,
    $: (id) => (id === 'analystDayBriefBody' ? body : null),
    esc: (t) => String(t), _ALH_WORDS: ['zero', 'one', 'two', 'three'],
    _recsummaryLevel: () => 'full', RRAI: { masks: () => false },
    _analystViewedPeriod: () => VIEWED, fmtPeriod: (p) => p, _ccyAmt: (c, a) => '$' + a,
    _dmaaiFactsFor: () => null, _analystCardexFacts: () => ['Cardex ties.'],
    _txVarWarm: () => true, _txVarCache: { amt: [{ period: VIEWED, seg: { Purchasing: 42000 } }] }, _TXV_MODS: ['Purchasing'],
    _txvRowSnap: null,
    aiExplain: (prompt, o) => { sent = { prompt, sys: o.system }; return Promise.resolve({ ok: true, text: 'x', prompt }); },
  };
  vm.createContext(sb);
  vm.runInContext(['_analystFirstJob', '_analystDayBriefGrounding', '_analystTxFacts', '_analystBriefLead', '_analystBriefRun']
    .map((n) => fn(src, n)).join('\n'), sb, { filename: 'home.html:first-job' });
  sb.H = h; sb.TX = tx || TX;
  vm.runInContext("_analystBriefLead(1, '90001', 'USD', false, H, TX)", sb);
  const r = await vm.runInContext('_analystBriefRun()', sb);
  if (!r.ok || !sent) { console.log('HARNESS BROKEN: the day read sent nothing: ' + JSON.stringify(r)); process.exit(1); }
  const start = (body.innerHTML.match(/start with <b>([^<]*)<\/b>/) || [])[1] || '';
  const fact = (sent.prompt.match(/^START HERE \([^)]*\): Data Health - (.*)\.$/m) || [])[1] || '';
  const task = (sent.prompt.match(/Write at most TWO bullets: ([^\n]*)/) || [])[1] || '';
  return { banner: start, fact, task, bullet1: task.split('(2)')[0], bullet2: task.split('(2)')[1] || '', sys: sent.sys, prompt: sent.prompt };
}

let reds = [], quiet = false;
function check(name, ok, detail) {
  if (!ok) reds.push(name.split(' ')[0]);
  if (!quiet) console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name + (ok ? '' : '   ' + detail));
}

async function suite(src) {
  reds = [];
  const opensOnPeriod = (s) => /OPEN ON THE VIEWED PERIOD, always/.test(s.sys) && /VIEWED PERIOD/.test(s.bullet1);
  const opensOnItem = (s) => /OPEN ON THE START HERE ITEM/.test(s.sys) && !/OPEN ON THE VIEWED PERIOD/.test(s.sys)
    && /start with the START HERE item/.test(s.bullet1);

  const one = await surfaces(src, { detected: [GL], open: [], cleared: [] });
  check('B1 the banner starts with the finding', one.banner === 'GL Class Integrity', one.banner);
  check('B2 the AI starts with the finding the banner named', one.fact === one.banner && opensOnItem(one), JSON.stringify([one.fact, one.task]));
  check('B3 the viewed period is second, its variance still in the facts',
    /VIEWED PERIOD/.test(one.bullet2) && one.prompt.includes('In the VIEWED PERIOD ' + VIEWED + ' itself: Purchasing $42000'), one.task);
  check('B4 no other period\'s amount in the opening bullet',
    /no amount from a period other than the VIEWED PERIOD/.test(one.bullet1)
      && /Never put an amount from a period the reader is not viewing in the opening bullet/.test(one.sys), one.bullet1);
  const two = await surfaces(src, { detected: [RF, GL], open: [], cleared: [] });
  check('B5 with two findings both take the first', two.banner === 'Account roll forward' && two.fact === two.banner, JSON.stringify([two.banner, two.fact]));

  const cold = await surfaces(src, { detected: [GL], open: [], cleared: [] }, { warm: false });
  check('B6 with the variance not read yet the finding still leads', cold.fact === cold.banner && opensOnItem(cold)
    && /TRANSACTION VARIANCE: not read yet/.test(cold.prompt) && /leave this bullet out when [^;.]*not read yet/.test(cold.bullet2), cold.task);

  const none = await surfaces(src, { detected: [], open: [], cleared: [GL] });
  check('N1 with no finding the AI opens on the viewed period', none.fact === '' && !/START HERE/.test(none.prompt + none.sys) && opensOnPeriod(none), none.task);
  const unrun = await surfaces(src, { detected: [], open: [UNRUN], cleared: [] });
  check('N2 a check that could not run is not a finding', !/START HERE/.test(unrun.prompt + unrun.sys) && opensOnPeriod(unrun), unrun.task);
  return reds.join(',');
}

(async () => {
  console.log('The analyst banner and the AI name one first job (UI-288)');
  let bad = (await suite(HOME)) ? reds.length : 0;
  if (!bad) {
    const arm = async (label, from, to, want) => {
      const m = HOME.replace(from, () => to);
      if (m === HOME) { console.log('HARNESS BROKEN: arm "' + label + '" changed nothing'); process.exit(1); }
      quiet = true;
      const got = await suite(m);
      quiet = false;
      if (got !== want) bad++;
      console.log('  ' + (got === want ? 'ok  ' : 'FAIL') + '  arm: ' + label + ' reddened ' + (got || 'nothing') + '; needed ' + want);
    };
    await arm('the task opens on the viewed period again', "+ (first\n        ? 'Write", "+ (false\n        ? 'Write", 'B2,B3,B4,B6');
    await arm('the system rule opens on the viewed period again', "if (first) parts.push('OPEN ON", "if (false) parts.push('OPEN ON", 'B2,B4,B6');
    await arm('the banner picks its own item', 'esc(_analystFirstJob(h).title)', 'esc(h.detected[h.detected.length - 1].factTitle)', 'B5');
  }
  console.log('\nRESULT: ' + (bad ? bad + ' failed' : 'all passed'));
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('HARNESS BROKEN: ' + (e && e.stack)); process.exit(1); });
