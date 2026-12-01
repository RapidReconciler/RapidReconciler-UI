/* test-log-analyzer-csp.js -- the Help Desk Log Analyzer names the V7 page's CSP lines.
 *
 *   node Tools/test-log-analyzer-csp.js [page.html]   (default: HelpDesk/log-analyzer.html)
 *
 * A customer's V7 sign-in console (2026-12-01) showed one red line: DevTools fetching
 * simple-line-icons.min.css.map from cdnjs, refused by the page's CSP connect-src. It
 * is harmless (only DevTools asks for .map files, and the stylesheet itself loads under
 * style-src), but the analyzer filed it as "Unrecognized", and a CSP refusal of a REAL
 * call (sign-in, data) fell to the same bucket.
 *
 * Runs the SHIPPED rule table and classifyLine from the page's inline <script>.
 *
 *   C1  the source-map line from that console is noise, by its own name
 *   C2  the same CSP refusal for a non-.map address is flagged
 *   C3  control: an existing rule still takes its line (base.js URL visited is 'good')
 *   C4  a line about neither is still Unrecognized
 *
 * MUTATION CONTROL (run 2026-12-01): against main's page, C1 and C2 fail (both lines
 * fall to Unrecognized) and C3, C4 pass.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PAGE_PATH = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(__dirname, '..', 'HelpDesk', 'log-analyzer.html');
const PAGE = fs.readFileSync(PAGE_PATH, 'utf8').replace(/\r\n/g, '\n');
const rulesSrc = /\nconst CONSOLE_RULES = \[[\s\S]*?\n\];\n/.exec(PAGE);
const classifySrc = /\nfunction classifyLine\(line, rules\) \{[\s\S]*?\n\}\n/.exec(PAGE);
if (!rulesSrc || !classifySrc) { console.log('HARNESS BROKEN: CONSOLE_RULES or classifyLine not found'); process.exit(1); }

const ctx = {};
vm.createContext(ctx);
vm.runInContext(rulesSrc[0] + classifySrc[0] + '\nthis.CONSOLE_RULES = CONSOLE_RULES; this.classifyLine = classifyLine;', ctx);

let failures = 0;
function check(name, line, wantName, wantSeverity) {
  const got = ctx.classifyLine(line, ctx.CONSOLE_RULES).rule;
  const ok = got.name === wantName && got.severity === wantSeverity;
  if (!ok) failures++;
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name +
    (ok ? '' : '   got ' + JSON.stringify([got.name, got.severity]) + ' want ' + JSON.stringify([wantName, wantSeverity])));
}

const POLICY = '"connect-src \'self\' https://*.getgsi.com:* https://staging-valcspa.cloudapp.net '
  + 'https://rr-valc-spa.cloudapp.net http://valc-spa:* https://www.google-analytics.com". The request has been blocked.';

check('C1 source map refused by CSP is named noise',
  "Connecting to 'https://cdnjs.cloudflare.com/ajax/libs/simple-line-icons/2.4.1/css/simple-line-icons.min.css.map' "
    + 'violates the following Content Security Policy directive: ' + POLICY,
  'Source map blocked by CSP (DevTools only)', 'noise');
check('C2 a real call refused by CSP is flagged',
  "Connecting to 'https://agent.example.com:4443/resource/client/login' "
    + 'violates the following Content Security Policy directive: ' + POLICY,
  'Connection blocked by CSP', 'flag');
check('C3 control: base.js URL visited is still good',
  'base.js:5 URL visited /page/login', 'Agent loaded (URL Visited)', 'good');
check('C4 an unrelated line is still Unrecognized',
  'something nobody has a rule for', 'Unrecognized', 'noise');

if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nall passed');
