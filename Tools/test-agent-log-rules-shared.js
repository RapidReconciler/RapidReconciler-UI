/*
 * test-agent-log-rules-shared.js  --  VLC-223
 *
 * WHAT THIS GUARDS
 * ----------------
 * Two pages judge a RapidReconciler agent log: this repo's Help Desk Log
 * Analyzer (HelpDesk/log-analyzer.html, public) and VALC's Troubleshooting
 * Step 2 (templates/troubleshooting.html in the private Valc repo, held equal
 * to its Java port AgentLogRules.java). On 2026-10-28 the two tables shared 52
 * of 59 rules: three Help Desk root causes (read-only database, unset refresh
 * job name, SQL login timeout) were missing from VALC, four VALC rules were
 * missing here (so every DEBUG line in a V8 log read as "Unrecognized"), and
 * three shared rules had different patterns. Nothing compared the two repos.
 *
 * HOW THE TWO REPOS ARE KEPT EQUAL
 * --------------------------------
 * The UI repo is public and the Valc repo private, so only one direction can
 * read the other: Valc's CI can fetch a file from this repo, this repo's CI
 * cannot see Valc. So the shared table is written down HERE, as
 * HelpDesk/agent-log-rules.json (name, severity, pattern source, flags, in
 * order: everything that decides which rule takes a line), and:
 *   - this test fails when the Help Desk's table differs from the contract, in
 *     the same PR that changed it;
 *   - Valc's src/test/js/test-vlc223-help-desk-rules.js fails when VALC's table
 *     differs from the contract on this repo's main.
 * Notes and fixes are not in the contract: each page writes them for its reader.
 *
 * To change a rule: edit this page, run
 *   node Tools/test-agent-log-rules-shared.js --write
 * to rewrite the contract from it, merge, then make the same change to VALC's
 * troubleshooting.html and AgentLogRules.java. Valc's test is red until then,
 * which is the point.
 *
 * Fail-first: `node Tools/test-agent-log-rules-shared.js <old-page.html>`
 * runs the same assertions against another copy of the page.
 *
 * BLIND SPOTS, named:
 *   - Equal tables give equal verdicts only if the pages split a log into
 *     entries the same way. The entry-start pattern is not in the contract.
 *   - It cannot see VALC from here; the Valc test is the other half.
 */
'use strict';

const fs   = require('fs');
const path = require('path');
const vm   = require('vm');

const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const PAGE = args.find((a) => a !== '--write')
  ? path.resolve(args.find((a) => a !== '--write'))
  : path.join(__dirname, '..', 'HelpDesk', 'log-analyzer.html');
const CONTRACT = path.join(__dirname, '..', 'HelpDesk', 'agent-log-rules.json');

let failures = 0;
function check(name, pass, why) {
  if (pass) console.log('  PASS  ' + name);
  else { failures++; console.log('  FAIL  ' + name + (why ? '\n          ' + why : '')); }
}

// The page's shipped table and classifier, evaluated, not retyped.
function pageRules(html) {
  const start = html.indexOf('const AGENT_RULES = [');
  const end = html.indexOf('\n];', start);
  if (start < 0 || end < 0) throw new Error('const AGENT_RULES = [ ... ]; not found in ' + PAGE);
  const ctx = {};
  vm.runInNewContext(html.slice(start, end + 3).replace('const AGENT_RULES =', 'AGENT_RULES ='), ctx);
  return ctx.AGENT_RULES;
}
function pageRecovered(html, classify) {
  const m = /function recoveredBlips\(lines, rules\) \{[\s\S]*?\n\}/.exec(html);
  if (!m) throw new Error('function recoveredBlips not found in ' + PAGE);
  const ctx = { classifyLine: classify };
  vm.runInNewContext(m[0].replace('function recoveredBlips', 'recoveredBlips = function'), ctx);
  return ctx.recoveredBlips;
}
function pageClassifier(html) {
  const m = /function classifyLine\(line, rules\) \{[\s\S]*?\n\}/.exec(html);
  if (!m) throw new Error('function classifyLine not found in ' + PAGE);
  const ctx = {};
  vm.runInNewContext(m[0].replace('function classifyLine', 'classifyLine = function'), ctx);
  return ctx.classifyLine;
}
// VLC-288: `blip` and `proves` are part of the contract. A rule without one carries no such key, so the other
// 50-odd lines of the file did not change when they were added.
const shape = (rules) => rules.map((r) => Object.assign(
  { name: r.name, severity: r.severity, source: r.match.source, flags: r.match.flags },
  r.blip ? { blip: r.blip } : {}, r.proves ? { proves: r.proves } : {}));

// One rule per line, so a change to the contract reads as a one-line diff.
function render(rules) {
  return '{\n'
    + '  "about": "VLC-223. The agent-log rules the Help Desk Log Analyzer (HelpDesk/log-analyzer.html) and VALC\'s Troubleshooting Step 2 both use: name, severity, pattern source and flags, in the order they are tried; the first match takes the line. Written by node Tools/test-agent-log-rules-shared.js --write from the Help Desk page. Valc\'s test-vlc223-help-desk-rules.js reads this file from main.",\n'
    + '  "rules": [\n'
    + rules.map((r) => '    ' + JSON.stringify(r)).join(',\n') + '\n'
    + '  ]\n}\n';
}

const html = fs.readFileSync(PAGE, 'utf8');
const page = shape(pageRules(html));

if (WRITE) {
  fs.writeFileSync(CONTRACT, render(page));
  console.log('wrote ' + page.length + ' rules to ' + CONTRACT);
  process.exit(0);
}

console.log('page:     ' + PAGE);
console.log('contract: ' + CONTRACT);

// 1. ------------------------------------------------------------ the page against the contract
const contract = JSON.parse(fs.readFileSync(CONTRACT, 'utf8')).rules;
check('CONTROL: both parsed, with a table\'s worth of rules (page ' + page.length + ', contract ' + contract.length + ')',
      page.length > 50 && contract.length > 50);
{
  const pn = new Set(page.map((r) => r.name)), cn = new Set(contract.map((r) => r.name));
  const missing = contract.filter((r) => !pn.has(r.name)).map((r) => r.name);
  const extra = page.filter((r) => !cn.has(r.name)).map((r) => r.name);
  const moved = [];
  for (let i = 0; i < Math.max(page.length, contract.length); i++) {
    if (JSON.stringify(page[i]) !== JSON.stringify(contract[i])) {
      moved.push(i + ': page ' + JSON.stringify(page[i]) + '\n             contract ' + JSON.stringify(contract[i]));
    }
  }
  check('every contract rule is on the page', missing.length === 0, 'missing: ' + missing.join(' | '));
  check('the page has no rule the contract lacks', extra.length === 0, 'extra: ' + extra.join(' | '));
  check('rule by rule, name, severity, pattern, flags and position match the contract (VALC reads the same file)',
        moved.length === 0, moved.slice(0, 4).join('\n          ')
        + (moved.length ? '\n          If the page change is intended: node Tools/test-agent-log-rules-shared.js --write,'
          + '\n          then make the same change in Valc (troubleshooting.html + AgentLogRules.java).' : ''));
  // MUTATION ARM: a one-word change on the page alone must be seen.
  // VLC-302 made WARN level noise, so the arm flips Instance start timeout, which is still a flag.
  const mutated = shape(pageRules(html.replace("match: /Instance did not start after \\d+ seconds/i, severity: 'flag'",
                                               "match: /Instance did not start after \\d+ seconds/i, severity: 'noise'")));
  check('MUTATION ARM: Instance start timeout made noise on the page alone differs from the contract',
        JSON.stringify(mutated) !== JSON.stringify(page) && JSON.stringify(mutated) !== JSON.stringify(contract));
}

// 2. ------------------------------------------------------------ what the shared rules do, through the page's classifier
{
  const rules = pageRules(html), classify = pageClassifier(html);
  const took = (line) => classify(line, rules).rule;
  const cases = [
    ['a V8 DEBUG line is routine, not Unrecognized',
     '2026-10-28T00:00:00.281Z DEBUG 19620 --- [client-services-agent] [main] c.r.c.s.Foo : routine', 'Routine DEBUG', 'noise'],
    ['a certificate failure logged at DEBUG is still critical (DEBUG is tried last)',
     '2026-10-28T00:00:00.281Z DEBUG 1 --- [x] [main] c.r.Foo : PKIX path building failed', "Don't trust VALC's security certificate", 'crit'],
    ['the data services\' accepted heartbeat facts are healthy',
     '2026-10-28T00:00:00.281Z DEBUG 1 --- [x] [scheduling-1] c.r.c.s.s.ValcHeartbeatReporter : Heartbeat-facts OK: 200 body={}', 'Reported its heartbeat facts', 'good'],
    ['a V8 Troubleshooting verdict is a page visit, even when it says "Login timed out"',
     '2026-10-28T11:39:31.623Z  WARN 1 --- [x] [exec-2] [b988f2c40e1b] c.r.c.s.c.TroubleshootingController      : troubleshooting verdict: sql.connection is fail after 15002 ms: Login timed out.',
     'V8 Troubleshooting verdict (a page visit, not a fault)', 'noise'],
    ['a dropped socket to a monitored database is flagged by name',
     '2026-10-05 13:46:17.490 ERROR 4242 --- [main] c.r.agent.db.DatabaseManagerServiceMsSqlImpl : Error when quering: Socket closed', 'Agent cannot reach a monitored database', 'flag'],
    ['a SQL login timeout takes its own heading ahead of the monitored-database rule',
     '2026-10-05 13:46:17.490 ERROR 4242 --- [main] c.r.agent.db.DatabaseManagerServiceMsSqlImpl : Error connecting to database: Login timed out', 'Timed out logging in to SQL Server', 'flag'],
    // A V7 customer, 2026-12-15 (a named instance on a dynamic port): these were read as a reboot blip with
    // "restart the service" advice, or as a generic Connection failure. Both drivers' wordings, and the stitched
    // entry where the exception sits under an ERROR line that names nothing.
    ['a refused SQL connection (V7, jTDS) takes its own heading ahead of the monitored-database rule',
     '2026-12-15 14:22:38.622  WARN 3260 --- [   scheduling-1] .r.a.s.i.DatabaseManagerServiceMsSqlImpl : Error connecting to database: Network error IOException: Connection refused: connect',
     'SQL Server refused the connection', 'flag'],
    ['a refused SQL connection in a stitched stack trace is named too',
     '2026-12-15 14:22:40.685 ERROR 3260 --- [   scheduling-1] c.r.a.t.s.company.CompanySyncService     : Error loading companies\n\njava.sql.SQLException: Network error IOException: Connection refused: connect\nCaused by: java.net.ConnectException: Connection refused: connect',
     'SQL Server refused the connection', 'flag'],
    ['a refused SQL connection (V8, mssql-jdbc) is named, not dropped as WARN level',
     '2026-12-15T14:30:00.000Z  WARN 1 --- [client-services-agent] [main] c.r.c.s.Foo : HikariPool-1 - Exception during pool initialization. com.microsoft.sqlserver.jdbc.SQLServerException: The TCP/IP connection to the host sql01, port 1433 has failed. Error: "Connection refused: connect. Verify the connection properties."',
     'SQL Server refused the connection', 'flag'],
    ['CONTROL: a heartbeat that carries the refused error in its state is still a heartbeat',
     '2026-12-15 14:25:21.874  INFO 3260 --- [   scheduling-1] c.r.agent.jms.ValcOutbound               : Sending heartbeat. States: [RunningInstanceState(uuid=x, errorMessage=java.sql.SQLException: Network error IOException: Connection refused: connect, port=34054)]',
     'Heartbeat', 'good'],
    ['CONTROL: a refused health probe is still startup noise',
     '2026-12-15 14:22:34.528 ERROR 3260 --- [   scheduling-1] c.r.a.service.impl.HealthServiceImpl     : Could not load health endpoint: I/O error on GET request for "https://127.0.0.1:49112/health": Connection refused: connect',
     'Health probe during startup (expected)', 'noise'],
    ['CONTROL: an ordinary ERROR is still ERROR level',
     '2026-10-05 13:46:17.490 ERROR 4242 --- [main] c.r.Foo : boom', 'ERROR level', 'crit'],
    ['CONTROL: a line no rule knows is still Unrecognized',
     '2026-10-05 13:46:17.490 TRACE 4242 --- [main] c.r.Foo : something new', 'Unrecognized', 'noise'],   // VLC-302: unknown is not a customer problem
  ];
  for (const [what, line, name, sev] of cases) {
    const r = took(line);
    check(what, r.name === name && r.severity === sev, 'got ' + r.name + ' [' + r.severity + ']');
  }
}

// 3. ------------------------------------------------------------ VLC-288: a blip the log shows recovered is not counted
{
  const rules = pageRules(html), classify = pageClassifier(html), recovered = pageRecovered(html, classify);
  const DB_DOWN = '2026-11-11 20:05:55.111  WARN 5544 --- [   scheduling-1] .r.a.s.i.DatabaseManagerServiceMsSqlImpl : Error connecting to database: Cannot open database "RapidReconciler_Acme" requested by the login.';
  const STALE = '2026-11-11T21:08:59.765Z  WARN 10992 --- [client-services-agent] [l-1:housekeeper] com.zaxxer.hikari.pool.PoolBase          : HikariPool-1 - Failed to validate connection ConnectionID:16 (The connection is closed.)';
  const PAUSE = '2026-11-11T21:09:26.035Z  WARN 10992 --- [client-services-agent] [l-1:housekeeper] com.zaxxer.hikari.pool.HikariPool        : HikariPool-1 - Thread starvation or clock leap detected (housekeeper delta=51s3ms).';
  const SQL_OK = '2026-11-11T21:34:44.700Z  INFO 12764 --- [client-services-agent] [0-45585-exec-10] [d330f8dfb289] c.r.c.services.config.RequestLogFilter : POST /admin/deploy/sql -> 200 in 5 ms';
  const SQL_SLOW = '2026-11-11T21:34:44.700Z  INFO 12764 --- [client-services-agent] [0-45585-exec-10] [d330f8dfb289] c.r.c.services.config.RequestLogFilter : POST /admin/deploy/sql -> 200 in 31000 ms';
  const SQL_500 = '2026-11-11T21:34:44.700Z  INFO 12764 --- [client-services-agent] [0-45585-exec-10] [d330f8dfb289] c.r.c.services.config.RequestLogFilter : POST /admin/deploy/sql -> 500 in 5 ms';
  const VALC_LOST = '2026-11-11 20:05:01.000  WARN 5544 --- [main] c.r.agent.jms.ValcOutbound : Reconnecting to VALC broker';
  const VALC_OK = '2026-11-11 20:06:01.000  INFO 5544 --- [main] c.r.agent.jms.ValcOutbound : Client queue - 0f8fad5b-d9cb-469f-a165-70867728950e';
  const PLAIN_WARN = '2026-11-11 20:07:01.000  WARN 5544 --- [main] c.r.Foo : something odd';
  const name = (l) => classify(l, rules).rule.name;
  check('the two pool lines after a reboot have names of their own, no longer "WARN level"',
        name(STALE) === 'Data services dropped a stale database connection' && name(PAUSE) === 'Data services paused briefly', name(STALE) + ' / ' + name(PAUSE));
  check('a database request that answered 2xx is the proof, and a 20-second one is still flagged first',
        name(SQL_OK) === 'Data services ran a database request' && name(SQL_SLOW) === 'A request took 20 seconds or more', name(SQL_OK) + ' / ' + name(SQL_SLOW));
  const r1 = recovered([DB_DOWN, STALE, PAUSE, SQL_OK], rules);
  check('THE 2026-11-12 CASE: three database blips followed by a working database request are all recovered',
        JSON.stringify(r1) === '[true,true,true,false]', JSON.stringify(r1));
  const r2 = recovered([SQL_OK, DB_DOWN, STALE], rules);
  check('a blip with nothing after it is NOT recovered: a connection down now still counts',
        JSON.stringify(r2) === '[false,false,false]', JSON.stringify(r2));
  const r3 = recovered([DB_DOWN, SQL_500, VALC_OK], rules);
  check('a failed request, or proof of the OTHER connection, recovers nothing', JSON.stringify(r3) === '[false,false,false]', JSON.stringify(r3));
  const r4 = recovered([VALC_LOST, DB_DOWN, VALC_OK], rules);
  check('each kind needs its own proof: VALC came back, the database did not', JSON.stringify(r4) === '[true,false,false]', JSON.stringify(r4));
  const r5 = recovered([PLAIN_WARN, SQL_OK, VALC_OK], rules);
  check('an unnamed WARN is never a blip, whatever follows it', JSON.stringify(r5) === '[false,false,false]', JSON.stringify(r5));
  // VLC-439, QAv8 2026-12-19: Demo3's (and Demo1's) one line held the log at Review for two days. SQL's 4060 says the
  // database was not open to the login yet; the generic login rule took it, and that rule is no blip.
  const NOT_OPEN = '2026-12-19 19:23:55.926 ERROR 7440 --- [   scheduling-1] .r.a.s.i.DatabaseManagerServiceMsSqlImpl : Script FAILED to execute: Cannot open database "RapidReconciler_Demo9" requested by the login. The login failed. ClientConnectionId:0cf351d9-aad2-4a0a-96e6-876d107cf26d';
  // The proof a broker log really carries after a start: on the dev box's broker log (2026-12-19) this line and
  // "Database connectivity: [OK]" come once per agent start. Every dbSystemStatus=success there (4,515) sits on a
  // "Sending heartbeat" line, which the earlier heartbeat rule takes, so a heartbeat proves nothing.
  const HEARTBEAT_OK = '2026-12-19 20:01:40.513  INFO 9956 --- [   scheduling-1] .r.a.s.i.DatabaseManagerServiceMsSqlImpl : Database connected with success.';
  const RRUSER = '2026-12-19 19:23:55.926 ERROR 7440 --- [   scheduling-1] c.r.agent.Foo : Login failed for user \'rruser\'.';
  check('VLC-439: "Cannot open database ... The login failed" is the database-unreachable blip, not a login failure',
        name(NOT_OPEN) === 'Agent cannot reach a monitored database', name(NOT_OPEN));
  check('CONTROL: a plain "Login failed for user" elsewhere is still the login failure rule',
        name(RRUSER) === 'Authentication or login failure', name(RRUSER));
  const r6 = recovered([NOT_OPEN, HEARTBEAT_OK], rules);
  check('VLC-439: the line followed by a database proof (Database connected with success) is recovered', JSON.stringify(r6) === '[true,false]', JSON.stringify(r6));
  // VLC-439, owner 2026-12-19: "Even after a successful login?" A heartbeat comes every 30 seconds and carries
  // dbSystemStatus=success only when the broker read the job status from that database, so it is the proof that comes
  // soonest. Behind the Heartbeat rule it was never seen; the real line from the dev box's broker log:
  const BEAT = '2026-12-19 21:34:54.240  INFO 9956 --- [   scheduling-1] c.r.agent.jms.ValcOutbound               : Sending heartbeat. States: [RunningInstanceState(uuid=14ec9863-ee6f-4c85-9bdc-54c5fb5e55f1, errorMessage=null, port=46894, up=true, revisionNumber=8.0-beta.150, dbSystemStatus=success, portInUse=false)]';
  const BEAT_UNKNOWN = BEAT.replace('dbSystemStatus=success', 'dbSystemStatus=unknown');
  check('VLC-439: a heartbeat whose database answered is "Successful instance state" (it was shadowed by "Heartbeat")',
        name(BEAT) === 'Successful instance state', name(BEAT));
  const r8 = recovered([NOT_OPEN, BEAT], rules);
  check('VLC-439: the line is recovered by the next heartbeat whose database answered', JSON.stringify(r8) === '[true,false]', JSON.stringify(r8));
  const r9 = recovered([NOT_OPEN, BEAT_UNKNOWN], rules);
  check('CONTROL: a heartbeat whose database did NOT answer (unknown) recovers nothing', JSON.stringify(r9) === '[false,false]', JSON.stringify(r9));
  const r7 = recovered([HEARTBEAT_OK, NOT_OPEN], rules);
  check('VLC-439: the same line with nothing after it still counts', JSON.stringify(r7) === '[false,false]', JSON.stringify(r7));
  // MUTATION ARM: a judgement that ignores order would clear the blip that has nothing after it.
  const loose = pageRecovered(html.replace('for (let i = lines.length - 1; i >= 0; i--) {', 'for (let i = 0; i < lines.length; i++) {'), classify);
  check('MUTATION ARM: read front to back, proof BEFORE a blip clears it, so the "down now" check above would fail',
        JSON.stringify(loose([SQL_OK, DB_DOWN, STALE], rules)) !== '[false,false,false]');
}

console.log('');
console.log(failures ? 'RESULT: ' + failures + ' failed' : 'RESULT: all passed');
process.exit(failures ? 1 : 0);
