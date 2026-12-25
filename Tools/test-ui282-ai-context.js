/* test-ui282-ai-context.js -- the page-context producer the AI panel reads (UI-282, AI launcher step 3).
 *
 *   node Tools/test-ui282-ai-context.js
 *
 * WHAT IS UNDER TEST. RRV8/ai-context.js is the one place the launcher's panel asks "where is the reader, what can
 * they ask, and how is it answered". It is run whole in a sandbox, then the three producers the shipping pages
 * register (Home, In Transit, As Of) are sliced out of the pages and run against it with their page functions stubbed.
 *
 *   C1  no producer: the context still names the page (from the file name), the title and the database
 *   C2  a producer's context fills view, tab, company and period; a producer that throws leaves the base context
 *   S1  suggestions: deduped, at most three of the page's own, most specific first, then the page's general one
 *   S2  a suggest() that throws, or a page with none, still offers the general question
 *   A1  ask goes to the producer's builder and returns its result; a builder that rejects becomes a sentence
 *   A2  a producer with no builder for the view (ask returns null) takes the default path under ITS feature, with
 *       the page and scope in the prompt and the company masked below Full
 *   A3  an empty question, a missing gate and an unknown feature each fail safe
 *   A4  an admin-*.html page with no producer asks under the admin feature (UI-283); any other page under ask
 *   H1  Home routes the analyst and the accountant to their own builders and the admin view to its own (UI-284)
 *   H2  UI-284: Home's suggestions come from page state (the drilled or largest out-of-balance company, an open entry
 *       modal, the analyst's day read, the administrator's day items), and each is asked on its own path
 *       under the admin feature; reading its context chooses no company
 *   H3  UI-288: the analyst's two ways of asking for the first job both get the day read
 *   T1  In Transit routes a view with an assistant to itAskRun and one without to the default path
 *   F1  As Of asks the free-text path
 *   F2  As Of suggests its two former Ask-card chips and asks each on its own path (UI-284)
 *
 * MUTATION CONTROLS: dropping the suggestion cap must turn S1 red; the default path ignoring the producer's feature
 * must turn A2 red; Home sending the analyst to the accountant's builder must turn H1 red; Home sending the drilled
 * company's question down the free-text path must turn H2 red.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RRV8_DIR = path.join(__dirname, '..', 'RRV8');
const read = (f) => fs.readFileSync(path.join(RRV8_DIR, f), 'utf8').replace(/\r\n/g, '\n');
const CTX_SRC = read('ai-context.js');

function producerBlock(file, page) {
  const src = read(file);
  const start = "  if (window.RRV8 && RRV8.aiContext) RRV8.aiContext.register({\n    page: '" + page + "',";
  const i = src.indexOf(start);
  if (i < 0 || src.indexOf(start, i + 1) >= 0) { console.log('HARNESS BROKEN: ' + file + ' does not register "' + page + '" exactly once'); process.exit(1); }
  const j = src.indexOf('\n  });', i);
  return src.slice(i, j + 6);
}
// UI-284: Home's suggestion helpers follow its registration, up to the accountant's question builder.
const HOME_BLOCK = (function () {
  const src = read('home.html'), reg = producerBlock('home.html', 'home');
  const i = src.indexOf(reg) + reg.length, j = src.indexOf("\n  // UI-282: the accountant's question, built and asked with no DOM", i);
  if (j < 0) { console.log('HARNESS BROKEN: home.html\'s suggestion helpers have no end anchor'); process.exit(1); }
  return reg + src.slice(i, j);
})();
const TRANSIT_BLOCK = producerBlock('transit.html', 'transit');
// UI-284: As Of's two suggested questions are a constant just above its registration.
const ASOF_Q_LINE = (read('inventory-asof.html').match(/\n  const ASOF_Q = [^\n]*/) || [''])[0];
if (!ASOF_Q_LINE) { console.log('HARNESS BROKEN: inventory-asof.html has no ASOF_Q'); process.exit(1); }
const ASOF_BLOCK = ASOF_Q_LINE + '\n' + producerBlock('inventory-asof.html', 'inventory-asof');

// A sandbox with the registry loaded. level: what RRAI.get answers; explain records what the default path sends.
function sandbox(ctxSrc, opts) {
  opts = opts || {};
  const sent = [], errors = [];
  const sb = {
    console: { log() {}, warn() {}, error(...a) { errors.push(a.join(' ')); } },
    location: { pathname: '/RRV8/' + (opts.file || 'admin-users.html') },
    document: { title: opts.title || 'Users — RapidReconciler' },
    RRDB: { active: () => ({ n: 'RapidReconciler_Prod_V8' }) },
    CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
    dispatchEvent() {},
    RRAI: { FEATURES: ['summaries', 'explain', 'ask', 'drafting', 'admin'], get: () => opts.level || 'full', masks: (t) => t !== 'full' },
  };
  sb.window = sb;
  sb.RRV8 = {
    aiGate: opts.noGate ? undefined : () => ({ explain: (p, o) => { sent.push({ prompt: p, feature: o.feature }); return Promise.resolve({ ok: true, text: 'answer @@DOCS admin-users@@', prompt: p }); } }),
    aiDocs: { catalogPrompt: () => 'RELATED HELP DOCS you may cite\n', extractDocs: (t) => ({ text: t.replace(/\s*@@DOCS[^@]*@@/, ''), slugs: ['admin-users'] }) },
    AI_REGISTER: 'REGISTER',
  };
  vm.createContext(sb);
  vm.runInContext(ctxSrc, sb, { filename: 'ai-context.js' });
  return { sb, sent, errors, C: sb.RRV8.aiContext };
}

let failures = 0; const reds = [];
function check(id, name, cond, detail) {
  if (!cond) { failures++; reds.push(id); }
  console.log('  ' + (cond ? 'ok  ' : 'FAIL') + '  ' + id + ' ' + name + (cond || !detail ? '' : '\n          ' + detail));
}

async function run(srcs) {
  const ctxSrc = srcs.ctx, homeBlock = srcs.home;

  // C1
  { const { C } = sandbox(ctxSrc);
    const c = C.current();
    check('C1', 'no producer: page, title and database', c.page === 'admin-users' && c.title === 'Users' && c.database === 'RapidReconciler_Prod_V8' && c.view === '' && c.focus === null, JSON.stringify(c)); }
  // C1b (UI-286): the database category config.js puts on the tab stays off the title the panel and the prompt read
  { const { C, sent } = sandbox(ctxSrc, { title: '[DEV] Users \u2014 RapidReconciler' });
    const c = C.current();
    await C.ask('What does this page control?');
    const p = (sent[0] || {}).prompt || '';
    check('C1b', 'a "[DEV] " tab tag is not in the title or the prompt',
      c.title === 'Users' && /"Users" page/.test(p) && !/\[DEV\]/.test(p), JSON.stringify({ title: c.title, prompt: p.slice(0, 120) })); }
  // C2
  { const { C, errors } = sandbox(ctxSrc);
    C.register({ page: 'p', context: () => ({ view: 'analyst', tab: 'work', company: '90001', period: 'Nov 2026', page: 'ignored' }) });
    const a = C.current();
    C.register({ page: 'p', context: () => { throw new Error('boom'); } });
    const b = C.current();
    check('C2', 'a producer fills the context; one that throws leaves the base and logs',
      a.page === 'p' && a.view === 'analyst' && a.tab === 'work' && a.company === '90001' && a.period === 'Nov 2026'
      && b.page === 'p' && b.view === '' && errors.some((e) => /context failed/.test(e)), JSON.stringify([a, b, errors])); }
  // S1
  { const { C } = sandbox(ctxSrc, { file: 'home.html' });
    C.register({ page: 'home', suggest: () => [{ text: 'Why is company 90001 $31.4K out?' }, { text: 'why is company 90001 $31.4K out?' }, { text: 'B' }, { text: '' }, { text: 'C' }, { text: 'D' }] });
    const s = C.suggestions().map((x) => x.text);
    check('S1', 'deduped, three of the page\'s own, then the general one',
      JSON.stringify(s) === JSON.stringify(['Why is company 90001 $31.4K out?', 'B', 'C', 'What should I work on first?']), JSON.stringify(s));
    C.register({ page: 'home', suggest: () => [{ text: 'What should I work on first?' }] });
    const t = C.suggestions().map((x) => x.text);
    check('S1b', 'the general question is not offered twice', JSON.stringify(t) === JSON.stringify(['What should I work on first?']), JSON.stringify(t)); }
  // S2
  { const { C } = sandbox(ctxSrc);
    const none = C.suggestions();
    C.register({ page: 'inventory-asof', suggest: () => { throw new Error('x'); } });
    const thrown = C.suggestions();
    check('S2', 'no suggest, or one that throws, still offers the general question',
      none.length === 1 && none[0].text === 'What does this page do?' && thrown.length === 1 && thrown[0].text === 'How are we trending?', JSON.stringify([none, thrown])); }
  // A1
  { const { C, sent } = sandbox(ctxSrc);
    C.register({ page: 'p', ask: (q) => Promise.resolve({ ok: true, text: 'built: ' + q, slugs: ['x'], prompt: 'P' }) });
    const a = await C.ask('  why?  ');
    C.register({ page: 'p', ask: () => Promise.reject(new Error('net')) });
    const b = await C.ask('why?');
    C.register({ page: 'p', ask: () => { throw new Error('sync'); } });
    const c = await C.ask('why?');
    check('A1', 'the builder answers; a rejection and a throw become sentences',
      a.ok && a.text === 'built: why?' && a.prompt === 'P' && !b.ok && /Could not reach AI/.test(b.why) && !c.ok && /could not build/.test(c.why) && sent.length === 0,
      JSON.stringify([a, b, c, sent.length])); }
  // A2
  { const { C, sent } = sandbox(ctxSrc, { level: 'scrubbed' });
    C.register({ page: 'admin-users', feature: 'admin', context: () => ({ company: '90001', period: 'Nov 2026' }), ask: () => null });
    const r = await C.ask('What does this page control?');
    const s = sent[0] || {};
    check('A2', 'no builder: the default path, under the producer\'s feature, page and scope in the prompt, company masked',
      r.ok && r.text === 'answer' && r.slugs[0] === 'admin-users' && sent.length === 1 && s.feature === 'admin'
      && /"Users" page/.test(s.prompt) && /company Entity A/.test(s.prompt) && !/90001/.test(s.prompt) && /period Nov 2026/.test(s.prompt)
      && /RELATED HELP DOCS/.test(s.prompt) && /Question: What does this page control\?/.test(s.prompt),
      JSON.stringify({ r, feature: s.feature, prompt: s.prompt })); }
  // A3
  { const { C } = sandbox(ctxSrc);
    const empty = await C.ask('   ');
    const g = sandbox(ctxSrc, { noGate: true });
    const nogate = await g.C.ask('why?');
    const f = sandbox(ctxSrc);
    f.C.register({ page: 'p', feature: 'not-a-feature' });
    await f.C.ask('why?');
    check('A3', 'empty question, missing gate, unknown feature',
      !empty.ok && empty.why === 'Type a question first.' && !nogate.ok && /did not load on this page/.test(nogate.why) && f.sent[0].feature === 'ask',
      JSON.stringify([empty, nogate, f.sent])); }

  // A4 (UI-283): an admin page asks under admin with no producer; any other page under ask.
  { const adm = sandbox(ctxSrc, { file: 'admin-users.html' });
    await adm.C.ask('What does this page control?');
    const inv = sandbox(ctxSrc, { file: 'inventory-reroll.html' });
    await inv.C.ask('What does this page do?');
    check('A4', 'an admin page with no producer asks under admin; another page under ask',
      adm.sent[0] && adm.sent[0].feature === 'admin' && inv.sent[0] && inv.sent[0].feature === 'ask', JSON.stringify([adm.sent, inv.sent].map((s) => s.map((x) => x.feature)))); }

  // H1 / H2: Home's producer and its suggestion helpers, run as shipped.
  { const { sb, C, sent } = sandbox(ctxSrc, { file: 'home.html', title: 'Home — RapidReconciler' });
    const calls = [];
    let role = 'analyst', sv = 'reports';
    const run = (tag) => (q) => { calls.push(tag + ':' + q); return Promise.resolve({ ok: true, text: tag, prompt: 'p' }); };
    const modals = { oeModal: { hidden: true }, jeModal: { hidden: true } };
    Object.assign(sb, {
      _viewRole: () => role, _curSubView: () => sv, _briefScope: () => ({ period: 'Nov 2026' }), _acctGlScopeCo: '90002',
      _analystAskRun: run('analyst'), _acctAskRun: run('accountant'), _adminAskRun: run('admin'), _acctAnalyzeRun: run('analyze'),
      _wlCauseRun: run('next'), _analystBriefRun: () => run('day')(''), _oeAiRun: () => run('oe')(''), _jeAiRun: () => run('je')(''),
      $: (id) => modals[id] || null, _oeAiEntry: null, _jeSummary: [], _jeRevealing: false, _analystBriefLast: null,
      _acctData: { companies: [{ co: '90001', oob: 50 }, { co: '90002', oob: -3000 }, { co: '90003', oob: 0.5 }] },
      _admDayItems: [{ band: 'Troubleshooting', text: 'Data loads: 1 issue \u00b7 Data refresh', state: 'watch' },
                     { band: 'Team & Access', text: 'Access review is overdue', state: 'attention' },
                     { band: 'Instance health', text: 'Data purge: runs Sunday', state: 'todo' }],
    });
    vm.runInContext(homeBlock, sb, { filename: 'home.html:producer' });
    const sugg = () => C.suggestions().map((x) => x.text);
    const ctxA = C.current();
    const ra = await C.ask('q1');
    role = 'accountant'; sv = 'rec';
    const ctxRec = C.current();
    sv = 'account';
    const ctxAcct = C.current();
    const rb = await C.ask('q2');
    role = 'admin'; sv = 'home';
    const ctxAdm = C.current();
    await C.ask('q3');
    check('H1', 'Home: analyst, accountant and admin each to their own builder',
      ra.text === 'analyst' && rb.text === 'accountant' && JSON.stringify(calls) === JSON.stringify(['analyst:q1', 'accountant:q2', 'admin:q3'])
      && sent.length === 0 && ctxA.view === 'analyst' && ctxA.tab === 'reports' && ctxA.period === 'Nov 2026'
      && ctxA.company === '' && ctxRec.company === '' && ctxAcct.company === '90002',
      JSON.stringify({ calls, sent: sent.map((x) => x.feature), ctxA, ctxRec, ctxAcct }));
    // H1b (UI-286): the admin view carries no working period; the accountant's still does (the control)
    check('H1b', 'Home: no period on the admin view, the accountant\'s period on the accountant view',
      ctxAdm.view === 'admin' && ctxAdm.period === '' && ctxRec.period === 'Nov 2026', JSON.stringify({ ctxAdm, ctxRec }));

    // H3 (UI-288): the panel's general question is the day read's in other words, so it gets the day read; a question
    // about a variance, or a longer one, stays free text, and the accountant's is untouched.
    calls.length = 0;
    role = 'analyst';
    const general = sugg().slice(-1)[0];
    for (const q of [general, 'what should i start with today', 'Which transaction variance should I work first?',
      'What should I work on first in Purchasing?']) await C.ask(q);
    role = 'accountant'; await C.ask(general);
    check('H3', 'Home: both ways the analyst asks for the first job get the day read',
      general === 'What should I work on first?' && JSON.stringify(calls) === JSON.stringify(['day:', 'day:',
        'analyst:Which transaction variance should I work first?', 'analyst:What should I work on first in Purchasing?',
        'accountant:What should I work on first?']), JSON.stringify(calls));

    calls.length = 0;
    const got = {};
    role = 'accountant'; sv = 'rec'; got.rec = sugg();
    await C.ask(got.rec[0]);
    sv = 'account'; got.drilled = sugg();
    await C.ask(got.drilled[0]);
    modals.oeModal.hidden = false; sb._oeAiEntry = { pairs: [1] }; got.entry = sugg();
    await C.ask(got.entry[0]);
    modals.oeModal.hidden = true;
    role = 'analyst'; got.analystCold = sugg(); sb._analystBriefLast = { co: '90001' }; got.analyst = sugg();
    await C.ask(got.analyst[0]);
    role = 'admin'; got.admin = sugg();
    await C.ask(got.admin[0]);
    const want = {
      rec: ['What\u2019s the next step for Company 90002?', 'What should I check before closing the period?'],
      drilled: ['Why is Company 90002 out of balance?', 'What should I check before closing the period?'],
      entry: ['Summarize this entry for the approver', 'Why is Company 90002 out of balance?'],
      analystCold: ['Which transaction variance should I work first?'],
      analyst: ['What should I start with today?', 'Which transaction variance should I work first?'],
      // UI-286: a problem shaped "name: detail" asks what is wrong with it; the rest name their band
      admin: ['What\u2019s wrong with Data loads, and what should I do?',
              'Team & Access: Access review is overdue. What should I do?',
              'Instance health: Data purge: runs Sunday. What should I do?'],
    };
    const starts = Object.keys(want).every((k) => want[k].every((t, n) => got[k][n] === t));
    check('H2', 'Home\'s suggestions follow page state, and each is asked on its own path',
      starts && JSON.stringify(calls) === JSON.stringify(['next:90002', 'analyze:90002', 'oe:', 'day:',
        'admin:Explain this and what I should do about it. Troubleshooting: Data loads: 1 issue \u00b7 Data refresh']),
      JSON.stringify({ got, calls })); }

  // T1: In Transit's producer.
  { const { sb, C, sent } = sandbox(ctxSrc, { file: 'transit.html' });
    const calls = []; let vr = 'accountant';
    Object.assign(sb, {
      viewRole: () => vr, ROLE_ASST: { analyst: 'x', accountant: 'y' }, S: { tab: 'variance', company: '90003', period: 'Oct 2026' },
      itAskRun: (q, v) => { calls.push(v + ':' + q); return Promise.resolve({ ok: true, text: 'T', prompt: 'pt' }); },
    });
    vm.runInContext(srcs.transit, sb, { filename: 'transit.html:producer' });
    const c = C.current(); const r = await C.ask('q');
    vr = 'admin'; await C.ask('q2');
    check('T1', 'In Transit: assistant views to itAskRun, others to the default path',
      r.text === 'T' && JSON.stringify(calls) === JSON.stringify(['accountant:q']) && sent.length === 1 && sent[0].feature === 'ask'
      && c.view === 'accountant' && c.tab === 'variance' && c.company === '90003' && c.period === 'Oct 2026', JSON.stringify({ calls, c })); }

  // F1: As Of's producer.
  { const { sb, C } = sandbox(ctxSrc, { file: 'inventory-asof.html' });
    const calls = [];
    Object.assign(sb, {
      _ensureSolo: () => '90004', _data: { _meta: { period: 'Sep 2026' } },
      asofAskRun: (k, q) => { calls.push(String(k) + ':' + q); return Promise.resolve({ ok: true, text: 'F', prompt: 'pf' }); },
    });
    vm.runInContext(srcs.asof, sb, { filename: 'inventory-asof.html:producer' });
    const c = C.current(); const r = await C.ask('how much?');
    check('F1', 'As Of asks the free-text path with its company and period',
      r.text === 'F' && JSON.stringify(calls) === JSON.stringify(['null:how much?']) && c.company === '90004' && c.period === 'Sep 2026', JSON.stringify({ calls, c }));
    // F2 (UI-284): the Ask card's two chips are the panel's suggestions, each asked on its own path.
    const sugg = C.suggestions().map((x) => x.text);
    calls.length = 0;
    await C.ask('How are we trending?'); await C.ask('How is perpetual inventory calculated?');
    check('F2', 'As Of suggests its two former Ask-card chips and asks each on its own path',
      JSON.stringify(sugg) === JSON.stringify(['How are we trending?', 'How is perpetual inventory calculated?'])
      && JSON.stringify(calls) === JSON.stringify(['trend:How are we trending?', 'calc:How is perpetual inventory calculated?']), JSON.stringify({ sugg, calls })); }
}

function mutate(src, from, to, what) {
  if (src.split(from).length !== 2) { console.log('HARNESS BROKEN: mutation anchor for "' + what + '"'); process.exit(1); }
  return src.split(from).join(to);
}

(async () => {
  const base = { ctx: CTX_SRC, home: HOME_BLOCK, transit: TRANSIT_BLOCK, asof: ASOF_BLOCK };
  console.log('ai-context.js and the three page producers');
  await run(base);
  const shipped = failures;
  const arms = [
    ['the suggestion cap is dropped', 'S1', Object.assign({}, base, { ctx: mutate(CTX_SRC, '|| out.length >= MAX_SPECIFIC', '', 'cap') })],
    ['the default path ignores the producer\'s feature', 'A2', Object.assign({}, base, { ctx: mutate(CTX_SRC, 'var feature = featureOf();', "var feature = 'ask';", 'feature') })],
    ['Home sends the drilled company\'s question down the free-text path', 'H2', Object.assign({}, base, { home: mutate(HOME_BLOCK, "      if (role === 'accountant' && (m = HOME_Q_WHY_RE.exec(q))) return _acctAnalyzeRun(m[1]);\n", '', 'home why') })],
    ['Home sends the analyst to the accountant\'s builder', 'H1', Object.assign({}, base, { home: mutate(HOME_BLOCK, "if (role === 'analyst') return _analystAskRun(q);", "if (role === 'analyst') return _acctAskRun(q);", 'home route') })],
    ['the tab\'s category tag is left on the title (UI-286)', 'C1b', Object.assign({}, base, { ctx: mutate(CTX_SRC, ".replace(/^\\s*\\[[^\\]\\n]{1,16}\\]\\s*/, '')", '', 'tag strip') })],
    ['Home sends the period on the admin view (UI-286)', 'H1b', Object.assign({}, base, { home: mutate(HOME_BLOCK, "period: role === 'admin' ? '' : (_briefScope().period || '')", "period: _briefScope().period || ''", 'admin period') })],
    ['the general question goes back to the free-text path (UI-288)', 'H3', Object.assign({}, base, { home: mutate(HOME_BLOCK, 'HOME_Q_FIRST_RE.test(q)', 'q === HOME_Q_DAY', 'first job') })],
    ['a to-do item is asked "what is wrong" (UI-286)', 'H2', Object.assign({}, base, { home: mutate(HOME_BLOCK, "(it.state === 'attention' || it.state === 'watch') && ", '', 'admin state') })],
  ];
  let armFail = 0;
  for (const [name, want, srcs] of arms) {
    failures = 0; reds.length = 0;
    const saved = console.log; console.log = () => {};
    try { await run(srcs); } finally { console.log = saved; }
    const hit = reds.includes(want);
    if (!hit) armFail++;
    console.log('  ' + (hit ? 'ok  ' : 'FAIL') + '  arm: ' + name + ' turns ' + want + ' red' + (hit ? '' : ' (reds: ' + reds.join(',') + ')'));
  }
  if (shipped || armFail) { console.log('\nFAIL: ' + shipped + ' assertion(s), ' + armFail + ' mutation control(s)'); process.exit(1); }
  console.log('\nPASS: every assertion and every mutation control');
})();
