/* test-ui293-db-switch-reset.js -- switching database on Home must finish (UI-293).
 *
 *   node Tools/test-ui293-db-switch-reset.js
 *
 * UI-284 removed `var _analystLeadSig` and left one assignment to it inside
 * resetScopedState(). home.html is strict, so that line threw on every database
 * switch: the header named the new database, the loaders never ran, and the
 * previous database's figures stayed on screen. Shipped in V8 UI 8.0.15 to 8.0.19.
 *
 *   R1  the shipped resetScopedState() runs to its last line when every name the
 *       page does not declare throws, as it does in a browser
 *   R2  mutation: put the removed line back and R1 must go red, naming it
 *   S1  no page or script in RRV8/ assigns a `_name` that nothing declares
 *   S2  mutation: the same line put back is found by the scan
 *
 * S1 reads names with a leading underscore only (the page-state convention here),
 * so it is not a full undeclared-variable check.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIR = path.join(__dirname, '..', 'RRV8');
const read = f => fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r\n/g, '\n');
let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : '\n       ' + detail));
}

const home = read('home.html');
const OPEN = '  function resetScopedState() {\n';
const at = home.indexOf(OPEN);
if (at < 0 || home.indexOf(OPEN, at + 1) >= 0) throw new Error('resetScopedState() is not in home.html exactly once');
const end = home.indexOf('\n  }\n', at);
const fnSrc = home.slice(at, end + 4);

// Uses are read with line comments off. Declarations are read from the raw text: taking
// block comments out with a pattern also takes out code after a '/*' inside a string.
function code(src) {
  return src.replace(/(^|\s)\/\/[^\n]*/g, '$1');
}
function declares(src, name) {
  const n = name.replace(/\$/g, '\\$');
  return new RegExp('(?:\\b(?:var|let|const|function|class)\\s+|[,(]\\s*)' + n + '(?![\\w$])').test(src);
}

// Any object, call or property the function touches; only an undeclared NAME may fail.
const soft = new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? undefined : soft,
  set: () => true, apply: () => soft, construct: () => soft
});
const REAL = new Set(['undefined', 'NaN', 'Object', 'Array', 'String', 'Math', 'JSON', 'Date', 'isNaN', 'parseInt']);
const BROWSER = new Set(['window', 'document', 'localStorage', 'sessionStorage', 'setTimeout', 'clearTimeout', 'console', 'RRV8', 'RRDB']);
function run(fn, page) {
  const src = page;
  const known = k => typeof k !== 'string' || BROWSER.has(k) || declares(src, k);
  const names = new Proxy({}, {
    has: (t, k) => typeof k === 'string' && !REAL.has(k) && k !== '__names',
    get: (t, k) => { if (k === Symbol.unscopables) return undefined; if (!known(k)) throw new ReferenceError(k + ' is not defined'); return soft; },
    set: (t, k) => { if (!known(k)) throw new ReferenceError(k + ' is not defined'); return true; }
  });
  const body = fn.slice(fn.indexOf('{') + 1, fn.lastIndexOf('}'));
  try {
    return vm.runInNewContext('with (__names) { (function () {' + body + '\n; return "finished"; })() }', { __names: names }, { timeout: 5000 });
  } catch (e) { return e.name + ': ' + e.message; }
}

const BAD = "    _analystLeadSig = '';\n";
const mutantFn = fnSrc.replace('    _analystBriefGen++;', BAD + '    _analystBriefGen++;');
if (mutantFn === fnSrc) throw new Error('mutation anchor is gone from resetScopedState()');

const got = run(fnSrc, home);
check('R1 a database switch clears every surface and finishes', got === 'finished', got);
const mut = run(mutantFn, home.replace(fnSrc, mutantFn));
check('R2 mutation: the removed line stops the switch', /_analystLeadSig is not defined/.test(mut), String(mut));

function undeclared(src, shared) {
  const c = code(src), out = new Set();
  const re = /(^|[^\w$.'"`-])(_[A-Za-z][\w$]*)\s*(?:=(?![=>])|\+\+|--|[-+*\/|&]=)/g;
  let m;
  while ((m = re.exec(c))) { if (!declares(src, m[2]) && !declares(shared, m[2])) out.add(m[2]); }
  return [...out];
}
const files = fs.readdirSync(DIR).filter(f => /\.(html|js)$/.test(f));
const shared = files.filter(f => /\.js$/.test(f)).map(read).join('\n');
const found = [];
files.forEach(f => undeclared(read(f), shared).forEach(n => found.push(f + ': ' + n)));
check('S1 no assignment to an undeclared _name in ' + files.length + ' files', files.length > 20 && !found.length, found.join(', '));
const seen = undeclared(home.replace(fnSrc, mutantFn), shared);
check('S2 mutation: the scan names the removed variable', seen.includes('_analystLeadSig'), seen.join(', '));

console.log(failures ? failures + ' FAILED' : 'all passed');
process.exit(failures ? 1 : 0);
