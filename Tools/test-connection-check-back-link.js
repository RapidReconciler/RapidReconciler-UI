// UI-271: the Connection Check's "Back to sign in" link.
//
// The page is served by the documentation site, not by V8, so its old
// href="../login.html" named a V8 page on the wrong host (and nothing at all once
// the site publishes a list instead of the repository). The link now returns to
// the page the visitor came from, and stays hidden when there is none (opened
// from an email). This runs the page's OWN script, sliced out of the shipped
// HTML, against a stub DOM: visible-and-goes-back with a referrer, hidden without.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PAGE = path.join(__dirname, '..', 'HelpDesk', 'connection-check.html');
const html = fs.readFileSync(PAGE, 'utf8');
let failed = 0;
function check(ok, label, detail) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (ok || detail === undefined ? '' : '\n        ' + detail));
  if (!ok) failed++;
}

const link = html.match(/<a class="back-link"[^>]*>/);
check(!!link, 'the page has its back link');
check(link && /\bid="backLink"/.test(link[0]) && /\bhidden\b/.test(link[0]),
  'the link starts hidden, so a page with no script support shows no dead link', link && link[0]);
check(!/href="[^"]*login\.html/.test(html), 'no link on the page points at login.html');

const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const SCRIPT = scripts.find((s) => s.indexOf("getElementById('backLink')") !== -1);
check(!!SCRIPT, 'the back-link script is on the page');

function run(referrer, historyLength) {
  let backs = 0;
  let handler = null;
  const el = { hidden: true, addEventListener(type, fn) { if (type === 'click') handler = fn; } };
  const ctx = vm.createContext({
    document: { referrer, getElementById: (id) => (id === 'backLink' ? el : null) },
    window: { history: { length: historyLength, back() { backs++; } } },
  });
  vm.runInContext(SCRIPT || '', ctx);
  let prevented = false;
  if (handler) handler({ preventDefault() { prevented = true; } });
  return { hidden: el.hidden, backs, prevented, wired: !!handler };
}

const fromV8 = run('https://rrapp.example.com/login.html', 2);
check(fromV8.hidden === false, 'came from a sign-in page: the link shows');
check(fromV8.wired && fromV8.backs === 1 && fromV8.prevented, 'clicking it goes back one page',
  JSON.stringify(fromV8));

const fromEmail = run('', 1);
check(fromEmail.hidden === true && !fromEmail.wired, 'opened from an email (no referrer): no link',
  JSON.stringify(fromEmail));

const freshTab = run('https://rrapp.example.com/login.html', 1);
check(freshTab.hidden === true, 'a referrer but nothing to go back to (new tab): no link',
  JSON.stringify(freshTab));

// Control: the stub can show the link at all, so the hidden results above are
// the script's decision and not a stub that never runs it.
check(fromV8.hidden !== fromEmail.hidden, 'control: the two cases differ');

console.log(failed ? failed + ' FAILED' : 'all passed');
process.exit(failed ? 1 : 0);
