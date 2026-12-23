/* test-ui287-ai-length.js -- UI-287: every AI answer a user reads is a few short bullets.
 *
 *   node Tools/test-ui287-ai-length.js
 *
 * Owner 2026-12-21: "Responses to users need to be Juniorized. There should be no novels. Bullet lists where possible,
 * especially with AI responses ... Transaction variance answers fall under the same constraint." Before this, length was
 * each surface's own call and several prompts asked for 2-5 sentences of prose, which outranks a shared rule: the task
 * wins over the register by the register's own wording. So both halves are checked on the text a page really sends.
 *
 * Runs the SHIPPED builders with RRV8/config.js run whole (real register, groundings and glossary); only page state and
 * formatters are stubbed.
 *
 *   L1  every surface's prompt carries the length rule, once
 *   L2  no surface's own task asks for prose or a run of sentences
 *   L3  the audit cover, printed in a report, is the one prose surface and says it overrides the length rule
 *   L4  the worklist read keeps its two-sentence "Recommended:" reply, which the page splits on
 *   L5  the administrator gets the length rule WITHOUT the analyst register
 *   C1  CONTROL: the L2 reader flags the wording these prompts used to carry
 *
 * MUTATION ARMS: the rule taken out of the register (L1), Transaction Variance's old wording back (L2), the
 * administrator's length line removed (L1,L5).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', 'RRV8', p), 'utf8').replace(/\r\n/g, '\n');
const SRC = {
  config: read('config.js'), home: read('home.html'), asof: read('inventory-asof.html'), transit: read('transit.html'),
  txv: read('inventory-transactions.html'), model: read('accounting-model-review.html'), ctx: read('ai-context.js'),
};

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
function line(src, re) {
  const m = src.match(re);
  if (!m) { console.log('HARNESS BROKEN: ' + re + ' not found'); process.exit(1); }
  return m[0];
}

function loadConfig(config) {
  const store = { getItem: () => null, setItem() {}, removeItem() {} };
  const w = { location: { search: '', hostname: 'localhost', pathname: '/', href: 'http://localhost/' }, addEventListener() {},
    dispatchEvent() {}, fetch: () => Promise.resolve({}) };
  w.window = w;
  // window IS the global object, as in a browser: config.js reads RRAI bare as well as window.RRAI.
  const sb = Object.assign(w, { localStorage: store, sessionStorage: store, console: { log() {}, warn() {}, error() {} },
    document: { getElementById: () => null, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: {}, cookie: '' },
    navigator: {}, URLSearchParams, URL, Date, setTimeout, clearTimeout, CustomEvent: function () {} });
  vm.createContext(sb);
  vm.runInContext(config, sb, { filename: 'config.js' });
  if (!w.RRV8 || !w.RRV8.AI_REGISTER) { console.log('HARNESS BROKEN: config.js defines no AI_REGISTER'); process.exit(1); }
  return w;
}

/** surface name -> the prompt it sends */
async function prompts(s) {
  const w = loadConfig(s.config), R = w.RRV8, out = {};
  const money = (...a) => '$' + a[a.length - 1];
  const run = (code, stubs, expr) => {
    const sb = Object.assign({ window: { RRV8: R, RRAI: w.RRAI }, RRV8: R, RRAI: { masks: (t) => t !== 'full' }, Promise, console,
      _jeAmt: money, _ccyAmt: money, _aiDocCatalogPrompt: () => '' }, stubs);
    vm.createContext(sb);
    vm.runInContext(code, sb);
    return vm.runInContext(expr, sb);
  };
  const sent = {}, capture = (k) => (p) => { sent[k] = p; return Promise.resolve({ ok: true, text: 'ok' }); };
  const entry = { co: '90001', ccy: 'USD', net: 4100, comp: { cf: 1000, tx: 3000, je: 100 }, pairs: [1], cfExcluded: 0 };

  out['adjusting entry'] = run(fn(s.home, '_oeAiPrompt'), { e: entry }, '_oeAiPrompt(e, "full")');
  await run(fn(s.home, '_jeAiRun'), { _jeSummary: [{ co: '90001', currency: 'USD', net: 10, driver: 'transactions', comps: [['transactions', 10]] }],
    _recsummaryLevel: () => 'full', aiExplain: capture('je') }, '_jeAiRun()');
  out['balancing entry'] = sent.je;
  out['analyst question'] = run(fn(s.home, '_analystPrompt'), {}, '_analystPrompt("why?", ["fact"])');
  out['cardex question'] = run(fn(s.home, '_analystCardexPrompt'), {}, '_analystCardexPrompt("why?", ["fact"])');
  out['administrator question'] = run(fn(s.home, '_adminAskPrompt'), { _teamInactive30: [], _adminBriefTasks: () => [],
    document: { getElementById: () => null } }, '_adminAskPrompt("how?", "full")');
  out['worklist read'] = run(fn(s.home, '_wlCausePrompt'), { _wlCauseFacts: () => 'facts' }, '_wlCausePrompt({}, "full", true)');
  await run(fn(s.home, '_auditCoSummary'), { f: { co: '90001', ccy: 'USD', per: '', gl: 1, perp: 1, oob: 0, n: 1, comps: {} },
    aiExplain: capture('audit') }, '_auditCoSummary(f, false, 0)');
  out['audit cover'] = sent.audit;
  const asof = { asofScopeText: () => 'Co 90001', asofHistoryBlock: () => 'history\n', asofFacts: () => 'facts', asofEffTier: () => 'full' };
  out['as-of trend'] = run(fn(s.asof, 'asofTrendPrompt'), asof, 'asofTrendPrompt([], [])');
  out['as-of question'] = run(fn(s.asof, 'asofFreeTextPrompt'), asof, 'asofFreeTextPrompt("why?", [], [])');
  await run(fn(s.asof, 'asofAskRun'), Object.assign({ asofAiExplain: capture('calc'), asofKeepSample() {}, _asofGate: null }, asof), 'asofAskRun("calc")');
  out['as-of definition'] = sent.calc;
  out['in transit question'] = run(fn(s.transit, 'itPrompt'), {}, 'itPrompt("analyst", "full", ["fact"], "why?", null)');
  await run(line(s.transit, /\n  var IT_BRIEF_ASK = [^\n]*/) + fn(s.transit, 'itBriefRun'), { _briefSrc: { src: {}, lead: '' }, aiLevel: () => 'full',
    itAnalystFacts: () => ['fact'], S: {}, _gate: { explain: capture('itbrief') } }, 'itBriefRun()');
  out['in transit day read'] = sent.itbrief;
  await run(fn(s.txv, '_txAnalyzeNarrate'), { _txAiTier: () => 'full', _txvFingerprintText: () => 'fp', formatPeriod: (p) => p,
    _txAiGate: () => ({ explain: capture('txv') }) }, '_txAnalyzeNarrate("90001", "2025-07-31", "lead", "fix", {})');
  out['transaction variance'] = sent.txv;
  for (const tier of ['grounded', 'full']) {
    out['model review ' + tier] = run(fn(s.model, 'assessPrompt'), { _aiTier: () => tier, _company: '90001', fmtMoney: money,
      _exclProgress: () => ({ totalAmt: 1, openAmt: 1, openClasses: 1 }), _exclFactLines: () => 'lines' }, 'assessPrompt()');
  }
  out['any other page'] = run(fn(s.ctx, 'defaultPrompt'), {}, 'defaultPrompt("how?", { title: "Purge" }, "full")');
  return { out, R };
}

// A request for prose: the word itself, or a count of sentences. "Never ... a paragraph" and "not ... prose" do not ask.
const asksForProse = (t) => (t.match(/continuous prose|\b(?:\d(?:\s*(?:-|to)\s*\d)?|ONE or TWO|TWO|three)\s+(?:short,?\s+|plain[- ]?(?:English)?\s+)*sentences/gi) || []);

let failures = 0, reds = [];
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failures++; reds.push(name.split(' ')[0]); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name + (ok ? '' : '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)));
}

async function suite(s) {
  reds = [];
  const { out, R } = await prompts(s);
  const names = Object.keys(out), rule = String(R.AI_LENGTH || 'AI_LENGTH is not defined');
  const PROSE_OK = ['audit cover', 'worklist read'];
  check('L1 all ' + names.length + ' surfaces carry the length rule once',
    names.filter((n) => typeof out[n] !== 'string' || out[n].split(rule).length !== 2), []);
  check('L2 no surface asks for prose or a run of sentences',
    names.filter((n) => !PROSE_OK.includes(n)).map((n) => [n, asksForProse(String(out[n]))]).filter((x) => x[1].length), []);
  check('L3 the audit cover stays prose and overrides the length rule',
    /Continuous prose, no bullets: [^\n]*OVERRIDES the bullet and length rules below/.test(out['audit cover']), true);
  check('L4 the worklist read keeps its two-sentence "Recommended:" reply',
    /Reply as TWO short sentences/.test(out['worklist read']) && /literal word "Recommended:"/.test(out['worklist read']), true);
  const adm = String(out['administrator question']);
  check('L5 the administrator gets the rule without the analyst register',
    [adm.includes(rule), adm.includes('The reader knows JD Edwards')], [true, false]);
  check('C1 CONTROL the reader flags the old wording', ['answer in 2-4 plain sentences', 'In 2-3 sentences of continuous prose',
    'Answer in 2-4 short, plain-English sentences', 'with ONE or TWO plain sentences', 'at most 3 bullets, each one sentence'].map((t) => asksForProse(t).length > 0),
    [true, true, true, true, false]);
  return [...new Set(reds)].join(',');
}

(async () => {
  console.log('AI answers are short bullets (UI-287)');
  await suite(SRC);
  const shipped = failures;
  let armsBad = 0;
  async function arm(label, key, from, to, want) {
    const mutated = SRC[key].replace(from, () => to);
    if (mutated === SRC[key]) { console.log('HARNESS BROKEN: arm "' + label + '" changed nothing'); process.exit(1); }
    console.log('\nmutation arm: ' + label);
    const got = await suite(Object.assign({}, SRC, { [key]: mutated }));
    if (got !== want) armsBad++;
    console.log('  ' + (got === want ? 'ok  ' : 'FAIL') + '  arm reddened ' + (got || 'nothing') + '; needed ' + want);
  }
  if (!shipped) {
    await arm('the register loses the length rule', 'config', '  window.RRV8.AI_LENGTH,\n', '', 'L1');
    await arm('Transaction Variance asks for prose again', 'txv', 'In at most 3 bullets, give the source fix that stops it recurring, then the mismatch it corrects.',
      'In 2-3 sentences of continuous prose, not bullets, explain the mismatch.', 'L2');
    await arm('the administrator loses the length rule', 'home', "(window.RRV8 && RRV8.AI_LENGTH ? RRV8.AI_LENGTH + '\\n' : '')", "''", 'L1,L5');
  }
  const total = shipped + armsBad;
  console.log('\nRESULT: ' + (total ? total + ' failed' : 'all passed'));
  process.exit(total ? 1 : 0);
})().catch((e) => { console.log('HARNESS BROKEN: ' + (e && e.stack)); process.exit(1); });
