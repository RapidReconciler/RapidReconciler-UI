/*
 * test-ui289-release-environment.js  --  UI-289
 *
 * A V8 UI release used to sign in to http://localhost:8080 on every host, because its
 * config.js was the dev box's. This packs a real release from this repository with
 * .github/scripts/package_v8_release.py, then runs the packed config.js as a browser on
 * each host would, and the packed index.html.
 *
 *   node Tools/test-ui289-release-environment.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
let failures = 0;
function check(name, got, want) {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (!pass) failures++;
  console.log((pass ? '  PASS  ' : '  FAIL  ') + name
    + (pass ? '' : '\n        got  ' + JSON.stringify(got) + '\n        want ' + JSON.stringify(want)));
}

function python(args) {
  for (const exe of ['python3', 'python']) {
    const r = spawnSync(exe, args, { cwd: ROOT, encoding: 'utf8' });
    if (!r.error && r.status === 0) return r.stdout;
    // Windows answers `python3` with a Store stub that exits non-zero, so try the next name.
    if (exe === 'python') throw new Error('python failed: ' + (r.error || r.stdout + r.stderr));
  }
}

// What a browser on `host` resolves from this config.js.
function resolve(source, host) {
  const ctx = {
    location: { protocol: 'https:', host: host, hostname: host.split(':')[0] },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { addEventListener: () => {}, readyState: 'loading' },
    addEventListener: () => {}, console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, setInterval: () => 0, URL, URLSearchParams
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  // Through RRDB: everything after it needs a page.
  const end = source.indexOf('})();', source.indexOf('window.RRDB = (function ()'));
  if (end < 0) throw new Error('config.js has no RRDB block');
  vm.runInContext(source.slice(0, end + 5), ctx);
  return { mode: ctx.RRENV.mode(), auth: ctx.RRENV.get('authBase'), valc: ctx.RRDB.valcBase(), missing: ctx.RRENV.missing() };
}

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ui289-'));
try {
  python(['.github/scripts/package_v8_release.py', '--version', '8.0.99', '--out', out]);
  const zip = path.join(out, 'rapidreconciler-v8-ui-8.0.99.zip');
  python(['-m', 'zipfile', '-e', zip, path.join(out, 'x')]);
  const read = (n) => fs.readFileSync(path.join(out, 'x', n), 'utf8');
  const released = read('RRV8/config.js');
  const dev = fs.readFileSync(path.join(ROOT, 'RRV8', 'config.js'), 'utf8');
  const QA = 'https://rrvalc-qav8.getgsi.com';

  new vm.Script(released, { filename: 'released config.js' });   // the whole file still parses without its dev blocks

  console.log('\nthe released config.js, by the host that serves it');
  check('QA signs in to the QA VALC', resolve(released, 'rapidreconciler-qav8.getgsi.com'),
    { mode: 'qa', auth: QA, valc: QA, missing: [] });
  for (const host of ['rr.acme.example.com', 'localhost:8765']) {
    check(host + ' is told sign-in is not configured, never given a guess', resolve(released, host),
      { mode: 'prod', auth: null, valc: '', missing: ['authBase', 'valcBase'] });
  }
  check('the made-up activity rows are not in a release', /RRDEMO/.test(released), false);

  console.log('\ncontrol: the dev config.js is unchanged on the dev box');
  check('the dev box still signs in to its own VALC', resolve(dev, 'localhost:8765'),
    { mode: 'staging', auth: 'http://localhost:8080', valc: 'http://localhost:8080', missing: [] });
  check('and still has the sample rows', /RRDEMO\.activityLog = /.test(dev), true);

  console.log('\nthe bare address');
  const script = /<script>([\s\S]*?)<\/script>/.exec(read('index.html'))[1];
  let went = null;
  vm.runInNewContext(script, { location: { search: '?testing=qa', hash: '#x', replace: (u) => { went = u; } } });
  check('/ opens login.html and keeps the query', went, 'login.html?testing=qa#x');
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}

console.log(failures ? '\n' + failures + ' FAILED' : '\nall passed');
process.exit(failures ? 1 : 0);
