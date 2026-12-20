/* test-ui285-data-loads-why.js -- why Data loads has an issue, on Home and on the page its row opens (UI-285).
 *
 *   node Tools/test-ui285-data-loads-why.js
 *
 * WHY THIS EXISTS. Owner, 2026-12-20, with screenshots of Home's Troubleshooting band ("Data loads: 1 issue") and the
 * Data Refresh page that row opens: "There is also nothing visible as to why there is an issue." The band gave a
 * count and the page gave a Refresh button, and neither named the check. No test ran Home's band painter at all.
 *
 * This runs the SHIPPED code, sliced out of the two pages, against the real RRV8/troubleshooting-rules.js and one
 * agent payload (Demo1's shape from test-troubleshooting-rules.js) in which the JD Edwards import failed:
 *
 *   H1  Home: the Data loads row names the failing check after the count, and its tooltip says what the check found
 *       and still says where the row leads; a clear area reads "OK" with its plain title
 *   R1  Data Refresh: the Data loads card lists the three checks worst first, the failing one with its "What to do",
 *       the clear ones without
 *   R2  Data Refresh: a failed read says so in the card instead of "Checking…" forever
 *   M1  Data Refresh's markup: the card, the rules script, no Home pill, and the help named for the AI panel only
 *       (owner: "On this particular page the home and help pills can be removed")
 *
 * TWO MUTATION CONTROLS: Home's row back to the bare count (must redden H1 only), and the card listing the checks in
 * the agent's order (must redden R1 only).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const HOME = read('RRV8/home.html');
const REFRESH = read('RRV8/admin-data-refresh.html');
const RULES = read('RRV8/troubleshooting-rules.js');

function cut(src, start, end, what) {
  const i = src.indexOf(start);
  const j = i < 0 ? -1 : src.indexOf(end, i + start.length);
  if (i < 0 || j < 0 || src.indexOf(start, i + 1) >= 0) { console.log('HARNESS BROKEN: cannot cut ' + what + ' once'); process.exit(1); }
  return src.slice(i, j + end.length);
}
const homeSrc = (h) => cut(h, '  var TS_DOT = ', '\n', 'TS_DOT') + cut(h, '  function _paintTsCard(states, sub) {', '\n  }\n', '_paintTsCard')
  + cut(h, '  function loadTroubleshootingCard() {', '\n  }\n', 'loadTroubleshootingCard');
const refreshSrc = (r) => cut(r, '  // ---- UI-285: the Data loads checks', '  let _running = false;', 'the Data loads card');

function rules() { const sb = { window: {} }; vm.createContext(sb); vm.runInContext(RULES, sb); return sb.window.RRV8.troubleshooting; }

// Demo1's payload with every check clear except the JD Edwards import, which failed.
const PAYLOAD = {
  database: 'RapidReconciler_Demo1', versions: { services: '0.2.0', database: '8.0-beta.133' },
  checks: [
    { name: 'sql.reachable', status: 'ok', text: 'Microsoft SQL Server 2022' },
    { name: 'sql.rr_dbs_present', status: 'ok', text: '4 visible to the RR Service.' },
    { name: 'sql.jde_job_present', status: 'ok', text: 'The refresh job exists.' },
    { name: 'sql.agent_service', status: 'ok', text: 'SQL Server Agent is running (startup Automatic).' },
    { name: 'sql.last_job_status', status: 'ok', text: 'The last data refresh finished Dec 19, 2026 11:09 PM.' },
    { name: 'sql.disk_free_mb', status: 'ok', text: '301,229 MB free of 523,246 MB on F:\\.' },
    { name: 'valc.reachable', status: 'ok', text: 'This server reached GSI.' },
  ],
  reconcile: { readable: true, reason: null, steps: 8895, currentErrors: [], resolvedErrors: 0, lastCompleted: '2026-12-20 03:00:27.396',
    scheduled: { kind: 'RUN', job: 'RapidReconciler_Demo1', step: 'Run B to C', runStatus: 1, runAt: '2026-12-20 02:00:27', messageId: 0, severity: 0, firstError: null, error: null } },
  ssis: { readable: true, reason: null, executionId: 10441, status: 'Failed', startTime: '2026-12-19 22:43:56', endTime: '2026-12-19 22:50:03', durationSeconds: 367, errors: [] },
};

let failures = 0, reds = [];
function check(id, name, ok, detail) {
  if (!ok) { failures++; reds.push(id); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + id + ' ' + name + (ok || !detail ? '' : '\n          ' + detail));
}
const tick = () => new Promise((r) => setImmediate(r));

// ---------------------------------------------------------------- Home's band
class Row {
  constructor(area, title) { this.attrs = { 'data-ts-area': area, title }; this.text = { textContent: 'Checking…' }; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  hasAttribute(k) { return k in this.attrs; }
  querySelector(sel) { return sel === '.data-row-text' ? this.text : null; }
}
async function runHome(home) {
  const TS = rules();
  // The titles home.html gives the three rows.
  const titleOf = (id) => { const m = home.match(new RegExp('id="' + id + '"[^>]*\\stitle="([^"]*)"')); return m ? m[1].replace(/&mdash;/g, '—') : null; };
  const rows = { Connections: new Row('Connections', titleOf('tsConnRow')), 'Data loads': new Row('Data loads', titleOf('tsLoadsRow')),
    'Database server': new Row('Database server', titleOf('tsServerRow')) };
  if (!rows['Data loads'].attrs.title) { console.log('HARNESS BROKEN: no title on #tsLoadsRow'); process.exit(1); }
  const els = { tsRow: { querySelectorAll: () => Object.values(rows) }, tsDot: new Row('', ''), tsSub: { textContent: '' } };
  const sb = {
    window: { RRV8: { troubleshooting: TS } }, RRV8: { troubleshooting: TS }, performance: { now: () => 0 },
    $: (id) => els[id] || null, isAdmin: () => true, _instanceDbs: () => [], _tsGen: 0, activeDb: () => ({ n: 'RapidReconciler_Demo1' }),
    rrFetch: () => Promise.resolve(JSON.parse(JSON.stringify(PAYLOAD))), console,
  };
  vm.createContext(sb);
  vm.runInContext(homeSrc(home) + '\nthis.load = loadTroubleshootingCard;', sb);
  sb.load();
  await tick(); await tick();
  const loads = rows['Data loads'], conn = rows.Connections;
  check('H1', 'Home: the Data loads row names the failing check, its tooltip what it found and where it leads; OK stays plain',
    loads.text.textContent === 'Data loads: 1 issue · JD Edwards import'
      && /^JD Edwards import: The last import, started .+, failed\.\nData loads — opens Data Refresh$/.test(loads.getAttribute('title'))
      && conn.text.textContent === 'Connections: OK' && conn.getAttribute('title') === 'Connections',
    JSON.stringify({ text: loads.text.textContent, title: loads.getAttribute('title'), conn: [conn.text.textContent, conn.getAttribute('title')] }));
}

// ---------------------------------------------------------------- Data Refresh's card
async function runRefresh(refresh, fetcher) {
  const TS = rules();
  const list = { innerHTML: '' };
  const sb = {
    window: { RRV8: { troubleshooting: TS } }, performance: { now: () => 0 }, console,
    $: (id) => (id === 'js-loads' ? list : null), rrFetch: fetcher,
    fetchErrText: (area, err) => 'The data service answered ' + err.status + '.',
  };
  vm.createContext(sb);
  vm.runInContext(refreshSrc(refresh) + '\nthis.load = loadLoads;', sb);
  sb.load();
  await tick(); await tick();
  return list.innerHTML;
}

async function run(home, refresh) {
  failures = 0; reds = [];
  await runHome(home);
  const html = await runRefresh(refresh, () => Promise.resolve(JSON.parse(JSON.stringify(PAYLOAD))));
  const items = [...html.matchAll(/<li class="check" data-state="(\w+)" data-key="([\w.]+)">([\s\S]*?)<\/li>/g)].map((m) => ({ state: m[1], key: m[2], todo: /What to do:/.test(m[3]) }));
  check('R1', 'Data Refresh: the Data loads checks, worst first, the failing one with What to do and the clear ones without',
    JSON.stringify(items) === JSON.stringify([{ state: 'fail', key: 'ssis', todo: true }, { state: 'ok', key: 'sql.last_job_status', todo: false }, { state: 'ok', key: 'reconcile', todo: false }])
      && /JD Edwards import/.test(html) && /failed\./.test(html),
    JSON.stringify(items));
  const err = await runRefresh(refresh, () => Promise.reject(Object.assign(new Error('nope'), { status: 503 })));
  check('R2', 'Data Refresh: a failed read says so in the card', /Couldn’t read the data load checks\. The data service answered 503\./.test(err) && !/Checking/.test(err), err);
  const strip = refresh.replace(/<!--[\s\S]*?-->/g, '');
  const body = (strip.match(/<body\b[^>]*>/) || [''])[0];
  check('M1', 'Data Refresh markup: the card and its rules script, no Home pill, help named for the AI panel only',
    /<ul class="checks" id="js-loads"/.test(strip) && /<script src="troubleshooting-rules\.js"><\/script>/.test(strip)
      && !/home-fab|topbar-home|corner-chrome"/.test(strip) && /data-help-src="[^"]+"/.test(body) && /data-help-trigger="ai"/.test(body),
    body);
  return reds.slice();
}

function mutate(src, from, to, what) {
  if (src.split(from).length !== 2) { console.log('HARNESS BROKEN: mutation anchor for ' + what); process.exit(1); }
  return src.split(from).join(to);
}

(async () => {
  console.log('Why Data loads has an issue (UI-285)');
  await run(HOME, REFRESH);
  const shipped = failures;
  const arms = [
    ['Home\'s row back to the bare count', 'H1', mutate(HOME, " + ' · ' + badHere.map(function (r) { return r.label; }).join(', ')", '', 'row names'), REFRESH],
    ['the card lists the checks in the agent\'s order', 'R1', HOME, mutate(REFRESH, '.sort(function (a, b) { return TS.RANK[a.state] - TS.RANK[b.state]; })', '', 'sort')],
  ];
  let armFail = 0;
  for (const [name, want, home, refresh] of arms) {
    const saved = console.log; console.log = () => {};
    let got; try { got = await run(home, refresh); } finally { console.log = saved; }
    const ok = got.join(',') === want;
    if (!ok) armFail++;
    console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  arm: ' + name + ' reddens ' + (got.join(',') || 'nothing') + '; needed ' + want + ' only');
  }
  console.log('\n' + (shipped || armFail ? 'RESULT: ' + shipped + ' failed, ' + armFail + ' arm(s) failed' : 'RESULT: all passed'));
  process.exit(shipped || armFail ? 1 : 0);
})();
