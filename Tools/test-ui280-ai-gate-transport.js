/* test-ui280-ai-gate-transport.js -- the AI gate's own VALC transport (UI-280).
 *
 *   node Tools/test-ui280-ai-gate-transport.js
 *
 * WHAT IS UNDER TEST. Five V8 pages called api/v1/ai/explain through wrappers of their own and skipped the gate
 * (RRV8/ai-gate.js). They now build a gate WITHOUT a `fetch`, and the gate talks to VALC itself. That transport is
 * new code, and the reason it exists is one defect: accounting-model-review.html's rrFetch drops `opts.query`, and
 * VALC answers a health call with no database as maxLevel "off", which a page would show as "AI is not in your
 * plan" to a client whose plan is Full. So the cases are about what reaches VALC, read off the stubbed
 * RRDB.valcFetch, and what the page is handed back:
 *
 *   T1  health carries the active database (name and uuid) on the query string
 *   T2  the explain POST: path with ?ctx=, the page's token, JSON body with prompt, feature, level, system
 *   T3  text() resolves the answer's text
 *   T4  not configured: text() rejects with the gate's sentence on aiWhy and reason 'not-configured', no POST
 *   T5  a VALC 504 reaches the page as the timeout sentence (RRV8.aiTimeout), reason 'error'
 *   T6  a call VALC never answers is stopped client-side and reads as that same timeout sentence
 *   T7  a page that passes its own fetch keeps it: valcFetch is not called
 *
 * MUTATION CONTROL: the transport with its query string dropped must turn T1 red, so T1 can fail.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const GATE = fs.readFileSync(path.join(__dirname, '..', 'RRV8', 'ai-gate.js'), 'utf8');
const TIMEOUT_DECL = 'var VALC_JSON_TIMEOUT_MS = 75000;';
const QUERY_LINE = "var path = String(area) + (q ? ((String(area).indexOf('?') >= 0 ? '&' : '?') + q) : '');";
for (const [lab, a] of [['timeout', TIMEOUT_DECL], ['query', QUERY_LINE]]) {
  if (GATE.split(a).length !== 2) { console.log('HARNESS BROKEN: the ' + lab + ' anchor is not in ai-gate.js exactly once'); process.exit(1); }
}
// The client-side stop is 75 s in the page; 30 ms here, so T6 runs in the test's time.
const FAST = GATE.replace(TIMEOUT_DECL, 'var VALC_JSON_TIMEOUT_MS = 30;');

const SLOW = 'The AI took too long to answer, so the request was stopped. Try again; a second try usually answers.';

function load(src, opts) {
  opts = opts || {};
  const st = { calls: [], pageFetch: 0 };
  const health = opts.health || { configured: true, maxLevel: 'full' };
  const sb = {
    console: { warn() {}, log() {}, error() {} },
    setTimeout, clearTimeout, Promise, Error, JSON, Object, String, encodeURIComponent,
    AbortController,
    localStorage: { getItem: (k) => (k === 'rrv8.token' ? 'TOKEN-1' : null) },
  };
  sb.window = sb;
  sb.RRAI = {
    FEATURES: ['summaries', 'explain', 'ask', 'drafting', 'admin'],
    get: () => 'full',
    declare: (f) => ({ feature: f, database: 'uuid-1', level: 'full' }),
    setPlan() {}, setFeatures() {},
  };
  sb.RRV8 = {
    // config.js's RRV8.aiTimeout rule (VLC-183); test-ai-timeout.js runs the real one.
    aiTimeout: (e) => (e && e.status === 504) ? ((e.serverMessage || '').trim() || SLOW) : '',
    aiRefusal: () => '',
  };
  sb.RRDB = {
    valcFetch: (p, init) => {
      st.calls.push({ path: p, init: init });
      if (p.indexOf('api/v1/ai/health') === 0) return Promise.resolve({ ok: true, json: () => Promise.resolve(health) });
      if (opts.explain === 'hang') {
        return new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
        });
      }
      if (opts.explain === 504) return Promise.resolve({ ok: false, status: 504 });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ text: '  the answer  ' }) });
    },
    responseError: (r) => { const e = new Error('HTTP ' + r.status); e.status = r.status; return Promise.resolve(e); },
  };
  vm.createContext(sb);
  vm.runInContext(src, sb, { filename: 'ai-gate.js' });
  const env = { activeDb: () => ({ n: 'RapidReconciler_Demo1', uuid: 'uuid-1' }) };
  if (opts.pageFetch) env.fetch = (area) => { st.pageFetch++; return Promise.resolve(area.indexOf('health') >= 0 ? health : { text: 'page' }); };
  return { st, gate: sb.RRV8.aiGate(env) };
}

let failures = 0, reds = [];
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failures++; reds.push(name.slice(0, 2)); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name + (ok ? '' : '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)));
}
const settle = (p) => p.then((v) => ({ v }), (e) => ({ e }));

async function runCases(src) {
  reds = [];
  {
    const { st, gate } = load(src);
    await gate.health();
    const h = st.calls[0] || { path: '' };
    check('T1 health carries the active database on its query', [h.path.indexOf('db=RapidReconciler_Demo1') > 0, h.path.indexOf('database=uuid-1') > 0], [true, true]);
  }
  {
    const { st, gate } = load(src);
    const r = await settle(gate.text('PROMPT', { feature: 'summaries', ctx: 'rollforward-co90001', system: 'SYS' }));
    const post = st.calls.find((c) => c.path.indexOf('api/v1/ai/explain') === 0) || { path: '', init: { headers: {}, body: '{}' } };
    const body = JSON.parse(post.init.body || '{}');
    check('T2 the explain POST: ctx, token, method, and the body the page used to send',
      [post.path, post.init.method, post.init.headers.Authorization, body.prompt, body.feature, body.level, body.system, body.database],
      ['api/v1/ai/explain?ctx=rollforward-co90001', 'POST', 'Bearer TOKEN-1', 'PROMPT', 'summaries', 'full', 'SYS', 'uuid-1']);
    check('T3 text() resolves the answer, trimmed', r.v, 'the answer');
  }
  {
    const { st, gate } = load(src, { health: { configured: false } });
    const r = await settle(gate.text('PROMPT', { feature: 'explain' }));
    check('T4 not configured: the sentence on aiWhy, its reason, and no POST',
      [r.e && r.e.aiReason, /not switched on for this installation/.test((r.e && r.e.aiWhy) || ''), st.calls.filter((c) => c.path.indexOf('explain') >= 0).length],
      ['not-configured', true, 0]);
  }
  {
    const { gate } = load(src, { explain: 504 });
    const r = await settle(gate.text('PROMPT', { feature: 'ask' }));
    check('T5 a VALC 504 reaches the page as the timeout sentence', [r.e && r.e.aiReason, r.e && r.e.aiWhy], ['error', SLOW]);
  }
  {
    const { gate } = load(src, { explain: 'hang' });
    const r = await settle(gate.text('PROMPT', { feature: 'ask' }));
    check('T6 a call VALC never answers is stopped and reads as the timeout sentence', [r.e && r.e.aiReason, r.e && r.e.aiWhy], ['error', SLOW]);
  }
  {
    const { st, gate } = load(src, { pageFetch: true });
    const r = await settle(gate.text('PROMPT', { feature: 'ask' }));
    check('T7 a page that passes its own fetch keeps it', [r.v, st.pageFetch, st.calls.length], ['page', 2, 0]);
  }
  return reds.slice();
}

(async () => {
  console.log('ai-gate.js transport, as shipped');
  const real = await runCases(FAST);
  const realFailures = failures;

  console.log('\nMUTATION: the transport drops the query string (the model review page\'s defect)');
  failures = 0;
  const mutant = await runCases(FAST.replace(QUERY_LINE, 'var path = String(area);'));
  const caught = mutant.indexOf('T1') >= 0;
  console.log('  ' + (caught ? 'ok  ' : 'FAIL') + '  the mutation turns T1 red (reds: ' + JSON.stringify(mutant) + ')');

  if (realFailures || !caught) { console.log('\nRESULT: ' + (realFailures ? realFailures + ' failed' : 'mutation NOT caught')); process.exit(1); }
  console.log('\nRESULT: all cases pass and the mutation is caught');
})();
