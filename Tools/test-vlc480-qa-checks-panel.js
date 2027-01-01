/* test-vlc480-qa-checks-panel.js -- QA's manual checks as a side panel in the app (VLC-480).
 *
 *   node Tools/test-vlc480-qa-checks-panel.js
 *
 * WHAT IS UNDER TEST. RRV8/qa-checks.js runs whole over a small fake DOM (jsdom is not a dependency of this repo), with a
 * stand-in for the VALC window that opened it. VALC's half of the conversation has its own suite in the Valc repo
 * (src/test/js/test-vlc480-checks-from-app.js); the message shapes here are the ones that suite asserts.
 *
 *   P1  a customer's window (nothing opened it) draws nothing, sends nothing and listens to nothing
 *   P2  opened by something that never answers: hello goes to VALC's address only, and nothing is drawn
 *   P3  the Releases page's answer draws the panel: each check, its screen button, Pass and Fail
 *   P4  a message from another address, or from another window, changes nothing
 *   P5  Pass sends the check with its note; a refusal is shown in VALC's words and the note is kept
 *   P6  Fail with no note, and a check that needs a note, are stopped at the note and send nothing
 *   P7  a screen button goes there: a tab of Home sets the role and tab Home reads, then opens it, or reloads on Home
 *   P8  the next screen draws the panel at once, with the note half typed, before VALC answers
 *   P9  the Releases page closed: the panel says so and turns Pass and Fail off
 *   P10 the same answer again does not redraw the panel (the click that came with it would be lost)
 *   P11 text from VALC is escaped
 *   P12 where the console has its own address, that address is the one spoken to and heard, not the sign-in one
 *   E1  the shipped QA settings name the console App Approval is served on (QA 2026-12-27: they did not)
 *   S1  the screens the checklist's own sentences name, and Home for one that names none
 *   S2  every screen's page exists, and each Home tab is one Home knows
 *   L1  every V8 page and the sign-in page load the panel after config.js
 *
 * MUTATION CONTROLS at the end: each named guard removed must turn its check red.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const SRC = read('RRV8/qa-checks.js');
const VALC = 'https://valc.test';

let pass = 0, fail = 0;
function check(what, ok, detail) {
  if (ok) { pass++; console.log('  ok    ' + what); }
  else { fail++; console.log('  FAIL  ' + what + (detail ? '\n        ' + detail : '')); }
}

function element() {
  const on = {}, attrs = {}, cls = new Set();
  return {
    on, attrs, innerHTML: '', textContent: '', hidden: false, scrollTop: 0, draws: 0,
    classList: { toggle: (c, v) => (v ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) },
    setAttribute(k, v) { attrs[k] = v; }, getAttribute: (k) => (k in attrs ? attrs[k] : null), hasAttribute: (k) => k in attrs,
    addEventListener(t, f) { (on[t] = on[t] || []).push(f); }, appendChild() {}, contains: () => false,
    querySelector: () => ({ scrollTop: 0, focus() {}, setSelectionRange() {} })
  };
}
function store(seed) {
  const m = Object.assign({}, seed);
  return { m, getItem: (k) => (k in m ? m[k] : null), setItem(k, v) { m[k] = String(v); }, removeItem(k) { delete m[k]; } };
}

const CHECKS = [
  { id: 1, text: 'Confirm in the RR app: You can now put away the setup steps on the Home screen.', noteRequired: false, result: null, note: null, checkedBy: null },
  { id: 2, text: 'The Transactions page loads its DMAAIs.', noteRequired: false, result: null, note: null, checkedBy: null },
  { id: 3, text: 'Note which V8 UI commit was served.', noteRequired: true, result: null, note: null, checkedBy: null },
  { id: 4, text: 'The Rec page shows totals.', noteRequired: false, result: 'FAIL', note: 'No totals', checkedBy: 'qa@getgsi.com' }];
const STATE = { bundle: 13, tag: 'bundle-20261224-103506', notes: '- A <b>note</b>', recorded: null, blocker: '3 of 4 not done', checks: CHECKS };

function boot(opts) {
  opts = opts || {};
  const src = opts.mutate ? SRC.replace(opts.mutate[0], opts.mutate[1]) : SRC;
  if (opts.mutate && src === SRC) throw new Error('arm changed nothing: ' + opts.mutate[0]);
  const at = opts.at || '/RRV8/home.html', made = [], on = {}, timers = new Map(); let n = 0;
  const opener = opts.noOpener ? null : { closed: false, got: [], postMessage(m, o) { this.got.push({ m: JSON.parse(JSON.stringify(m)), o }); } };
  const html = element();
  const document = {
    readyState: 'complete', documentElement: html, head: element(), body: element(), activeElement: null,
    currentScript: { src: 'https://app.test/RRV8/qa-checks.js' },
    createElement(tag) { const e = element(); e.tag = tag; made.push(e); return e; }, addEventListener() {}
  };
  const location = { href: 'https://app.test' + at, pathname: at.split('?')[0] };
  const win = { document, location, opener, RRENV: { get: (k) => (k === 'valcBase' ? opts.valc === undefined ? VALC : opts.valc : k === 'valcConsole' ? opts.console || null : null) },
    addEventListener(t, f) { (on[t] = on[t] || []).push(f); }, dispatchEvent() {} };
  win.window = win; win.self = win; win.top = win;
  const sb = Object.assign(win, { URL, JSON, console, CustomEvent: function () {}, sessionStorage: opts.session || store(), localStorage: opts.local || store(),
    setTimeout: (f, ms) => { timers.set(++n, { f, ms }); return n; }, clearTimeout: (i) => timers.delete(i) });
  vm.runInContext(src, vm.createContext(sb), { filename: 'qa-checks.js' });
  const p = { win, on, opener, made, html, session: sb.sessionStorage, local: sb.localStorage, went: [], timers };
  const nav = win.RRV8.qaChecks.nav; nav.to = (u) => p.went.push(u); nav.reload = () => p.went.push('reload');
  Object.defineProperty(p, 'panel', { get: () => made.find((e) => e.tag === 'aside') });
  p.hear = (m, origin, source) => (on.message || []).forEach((f) => f({ data: Object.assign({ rr: 'qa-checks' }, m), origin: origin || VALC, source: source || opener }));
  p.state = (over) => p.hear({ type: 'state', state: Object.assign(JSON.parse(JSON.stringify(STATE)), over) });
  p.click = (a) => { const b = element(); Object.assign(b.attrs, a); b.closest = () => b; p.panel.on.click.forEach((f) => f({ target: b })); };
  p.type = (id, v) => { const i = element(); i.attrs['data-qa-note'] = String(id); i.value = v; p.panel.on.input.forEach((f) => f({ target: i })); };
  p.sent = (t) => (opener ? opener.got.filter((x) => x.m.type === t) : []);
  p.late = () => { for (const [i, t] of [...timers]) { timers.delete(i); t.f(); } };
  p.row = (id) => (p.panel.innerHTML.match(new RegExp('<li data-qa-check="' + id + '"[\\s\\S]*?</li>')) || [''])[0];
  return p;
}

const BOTH = { 'data-c': '2', 'data-qa-r': 'PASS' };
const T = {
  P1() {
    const p = boot({ noOpener: true }), q = boot({ valc: null });
    return [!p.panel && !p.on.message && !q.panel && q.opener.got.length === 0 && !q.on.message, 'drew or listened'];
  },
  P2() {
    const p = boot(); p.late();
    return [p.opener.got.length === 1 && p.opener.got[0].o === VALC && p.opener.got[0].m.type === 'hello' && p.opener.got[0].m.rr === 'qa-checks' && !p.panel, JSON.stringify(p.opener.got)];
  },
  P3() {
    const p = boot(); p.state();
    const tx = p.row(2), done = p.row(4);
    return [p.panel && !p.panel.hidden && p.html.classList.contains('qa-open') && /1 of 4 done, 1 failed/.test(p.panel.innerHTML)
      && /data-qa-screen="tx">Open Transactions/.test(tx) && /data-qa-r="PASS"/.test(tx) && /data-qa-r="FAIL"/.test(tx)
      && /You are on Home/.test(p.row(1)) && /You are on Home/.test(p.row(3)) && /No totals/.test(done) && !/data-qa-r/.test(done), p.panel && p.panel.innerHTML];
  },
  P4() {
    const p = boot(), s = JSON.parse(JSON.stringify(STATE));
    p.hear({ type: 'state', state: s }, 'https://evil.test');
    const a = !p.panel;
    p.hear({ type: 'state', state: s }, VALC, {});
    const b = !p.panel;
    p.state();
    return [a && b && !!p.panel, 'other address drew: ' + !a + ', other window drew: ' + !b];
  },
  P5() {
    const p = boot(); p.state(); p.type(2, ' looked at item 4 '); p.click(BOTH);
    const r = p.sent('record');
    const busy = /Recording/.test(p.row(2)) && /data-qa-r="PASS" data-c="1" disabled/.test(p.panel.innerHTML);
    p.click(BOTH);                                             // while one is out
    p.hear({ type: 'saved', seq: 1, ok: false, message: 'Your session ended.' });
    const kept = /Your session ended/.test(p.row(2)) && /looked at item 4/.test(p.row(2));
    p.click(BOTH); p.hear({ type: 'saved', seq: 2, ok: true });
    return [r.length === 1 && r[0].o === VALC && r[0].m.bundle === 13 && r[0].m.check === 2 && r[0].m.result === 'PASS' && r[0].m.note === 'looked at item 4'
      && busy && kept && p.sent('record').length === 2 && !/looked at item 4/.test(p.row(2)), JSON.stringify([r, busy, kept, p.sent('record').length])];
  },
  P6() {
    const p = boot(); p.state();
    p.click({ 'data-c': '2', 'data-qa-r': 'FAIL' }); p.click({ 'data-c': '3', 'data-qa-r': 'PASS' });
    const none = p.sent('record').length === 0 && /Say what you saw/.test(p.row(2)) && /needs a note/.test(p.row(3));
    p.type(2, 'blank'); p.click({ 'data-c': '2', 'data-qa-r': 'FAIL' });
    return [none && p.sent('record').length === 1, JSON.stringify(p.sent('record'))];
  },
  P7() {
    const p = boot({ at: '/RRV8/inventory-transactions.html', local: store({ 'rrv8.subview': '{"analyst":"tools"}' }) }); p.state();
    p.click({ 'data-qa-screen': 'rec' });
    const sv = JSON.parse(p.local.m['rrv8.subview']);
    const q = boot(); q.state(); q.click({ 'data-qa-screen': 'rec' });
    const l = boot({ at: '/login.html' }); l.state(); l.click({ 'data-qa-screen': 'signin' }); l.click({ 'data-qa-screen': 'tx' });
    return [p.went.join() === 'https://app.test/RRV8/home.html' && p.local.m['rrv8.viewRole'] === 'accountant' && sv.accountant === 'rec' && sv.analyst === 'tools'
      && q.went.join() === 'reload' && l.went.join() === 'reload,https://app.test/RRV8/inventory-transactions.html', JSON.stringify([p.went, sv, q.went, l.went])];
  },
  P8() {
    const p = boot(); p.state(); p.type(2, 'half a no');
    const q = boot({ session: p.session, at: '/RRV8/inventory-transactions.html' });
    return [q.panel && !q.panel.hidden && /half a no/.test(q.row(2)) && /You are on Transactions/.test(q.row(2)), q.panel && q.row(2)];
  },
  P9() {
    const p = boot(); p.state(); p.opener.closed = true; (p.on.focus || []).forEach((f) => f());
    return [/VALC tab that opened this one is closed/.test(p.panel.innerHTML) && /data-qa-r="PASS" data-c="2" disabled/.test(p.panel.innerHTML), p.panel.innerHTML.slice(0, 600)];
  },
  P10() {
    const p = boot(); p.state(); p.panel.innerHTML = 'as it was'; p.state();
    const same = p.panel.innerHTML === 'as it was'; p.state({ tag: 'bundle-2' });
    return [same && /bundle-2/.test(p.panel.innerHTML), 'redrawn: ' + !same];
  },
  P11() {
    const p = boot(); p.state();
    return [/A &lt;b&gt;note&lt;\/b&gt;/.test(p.panel.innerHTML) && !/<b>note/.test(p.panel.innerHTML), ''];
  },
  P12() {
    const C = 'https://console.test', s = JSON.parse(JSON.stringify(STATE)), p = boot({ console: C });
    p.hear({ type: 'state', state: s }, VALC);
    const deaf = !p.panel;
    p.hear({ type: 'state', state: s }, C);
    return [p.opener.got.length === 1 && p.opener.got[0].o === C && deaf && !!p.panel, JSON.stringify([p.opener.got, deaf, !!p.panel])];
  }
};
const SAY = {
  P1: 'a window nothing opened, or with no VALC address, draws nothing and listens to nothing',
  P2: 'hello goes to VALC\'s address only; with no answer nothing is drawn',
  P3: 'the answer draws every check, with its screen, Pass and Fail',
  P4: 'another address or another window is not heard (control: VALC\'s is)',
  P5: 'Pass sends the check with its note, one at a time; a refusal shows and keeps the note',
  P6: 'Fail without a note, and a check that needs one, send nothing and say why',
  P7: 'a screen button opens the page, or Home on the right tab, and leaves other tabs as they were',
  P8: 'the next screen draws the panel at once with the note being typed',
  P9: 'the VALC tab closed: said, and Pass and Fail are off',
  P10: 'the same answer again redraws nothing; a new one does',
  P11: 'text from VALC is escaped',
  P12: 'a console with its own address is the one spoken to and heard'
};

console.log('RRV8/qa-checks.js: QA\'s manual checks in the app');
for (const k of Object.keys(T)) { const [ok, d] = T[k](); check(k + '  ' + SAY[k], ok, d); }

const Q = boot().win.RRV8.qaChecks;
const names = (t) => Q.screensIn(t).map((s) => s.k).join();
const WANT = [
  ['Confirm in the RR app: You can now put away the setup steps on the Home screen once you no longer need them.', 'home'],
  ['Confirm in the RR app: Release notes display in V8 again after they stopped appearing.', 'home'],
  ['Sign in to V8 as a standard user on each tested database. Home loads with figures.', 'signin,home'],
  ['The Rec page shows totals for the latest period on each tested database.', 'rec'],
  ['A cardex drill opens and its grid loads.', 'cardex'],
  ['An Excel export from the Rec page opens in Excel.', 'rec'],
  ['The Transactions page loads its DMAAIs.', 'tx'],
  ['Note which V8 UI commit the dev box served (VALC does not deploy the UI yet).', 'home'],
  ['Transaction Variance cards open faster.', 'txvar'],
  ['In Transit transactions export again.', 'itx'],
  ['Maintenance on the accounts we support.', 'home']];
const wrong = WANT.filter(([t, k]) => names(t) !== k).map(([t, k]) => t + ' -> ' + names(t) + ', wanted ' + k);
check('S1  each sentence of QA\'s checklist opens the screen it names', !wrong.length, wrong.join('\n        '));

{
  const p = boot({ at: '/RRV8/inventory-transactions.html' }); p.state();
  const bare = CHECKS.filter((c) => !/data-qa-screen=|You are on /.test(p.row(c.id))).map((c) => c.id);
  check('S3  every check has a link to its screen, the one whose words name none included (Home)',
    !bare.length && /data-qa-screen="home">Open Home/.test(p.row(3)), 'no link on: ' + bare.join());
}

// VALC's App button opens login.html?checks=<bundle>: the files saved from an older release go before the app opens.
const FRESH = (read('login.html').match(/<script>\s*(\/\* VLC-480:[\s\S]*?)<\/script>/) || [])[1] || '';
function arrive(search, src) {
  const o = { asked: [], went: [], late: null, answer: null };
  const w = { stop: () => o.asked.push('stop'), location: { search, replace: (u) => o.went.push(u) } };
  vm.runInNewContext(src || FRESH, { window: w, Date, setTimeout: (f) => { o.late = f; },
    fetch: (u, x) => { o.asked.push([u.split('?')[0], x.cache]); return { then: (ok, no) => { o.answer = ok; o.refused = no; } }; } });
  return o;
}
{
  const a = arrive('?checks=bundle-1'), waited = a.went.length === 0; a.answer(); a.late();
  const b = arrive('?checks=bundle-1'); b.refused();
  const c = arrive('?checks=bundle-1'); c.late();
  const d = arrive(''), e = arrive('?redirect=RRV8/home.html');
  check('F1  ?checks= stops the page loading, asks for fresh.json past the cache, then opens the sign-in page once, and opens it when that fails or hangs too',
    a.asked.join() === 'stop,fresh.json,no-store' && waited && a.went.join() === 'login.html' && b.went.join() === 'login.html' && c.went.join() === 'login.html',
    JSON.stringify([a.asked, a.went, b.went, c.went]));
  check('F2  any other way in asks nothing and goes nowhere', d.asked.length + d.went.length + e.asked.length + e.went.length === 0, '');
  const first = read('login.html');
  check('F3  it runs before the page loads a script or a style', FRESH && first.indexOf('/* VLC-480:') < first.search(/<script[^>]*src=|rel="stylesheet"/), '');
}

const HOME = read('RRV8/home.html');
const tabsOf = (role) => { const from = HOME.indexOf('\n    ' + role + ': [', HOME.indexOf('var SUBVIEWS = {')); return HOME.slice(from, HOME.indexOf('\n    ]', from)); };
const lost = Q.SCREENS.filter((s) => !fs.existsSync(path.join(ROOT, 'RRV8', s.to.page))
  || (s.to.tab && !new RegExp("\\{ k: '" + s.to.tab + "',").test(tabsOf(s.to.role)))).map((s) => s.k);
check('S2  every screen\'s page exists and every tab is one Home has', !lost.length && Q.SCREENS.filter((s) => s.to.tab).length > 3, lost.join());

const pages = fs.readdirSync(path.join(ROOT, 'RRV8')).filter((f) => f.endsWith('.html')).map((f) => ['RRV8/' + f, 'config.js', 'qa-checks.js'])
  .concat([['login.html', 'RRV8/config.js', 'RRV8/qa-checks.js']]);
const without = pages.filter(([f, c, q]) => { const s = read(f), a = s.indexOf('<script src="' + c + '"></script>'), b = s.indexOf('<script defer src="' + q + '"></script>'); return a < 0 || b < a; }).map((x) => x[0]);
check('L1  all ' + pages.length + ' pages load it after config.js', pages.length > 15 && !without.length, without.join());

// Read from the real settings as QA's host resolves them. The name is VALC's own (VALC_PUBLIC_BASE_URL, deploy/qav8).
const cfgSrc = read('RRV8/config.js'), cfgWin = {};
cfgWin.window = cfgWin; cfgWin.location = { hostname: 'rapidreconciler-qav8.getgsi.com' };
const from = cfgSrc.indexOf('window.RR_HOST_MODES = {'), to = cfgSrc.indexOf('\n};', cfgSrc.indexOf('window.RRENV = {'));
vm.runInNewContext(cfgSrc.slice(from, to + 3), cfgWin);
check('E1  on QA the console is rrvalcadmin-qav8, and sign-in stays rrvalc-qav8',
  cfgWin.RRENV.get('valcConsole') === 'https://rrvalcadmin-qav8.getgsi.com' && cfgWin.RRENV.get('valcBase') === 'https://rrvalc-qav8.getgsi.com',
  JSON.stringify([cfgWin.RRENV.get('valcConsole'), cfgWin.RRENV.get('valcBase')]));

const ARMS = [
  ['the console address is not read', ["window.RRENV.get('valcConsole') || ", ''], 'P12'],
  ['any address is heard', [' || e.origin !== origin', ''], 'P4'],
  ['any window is heard', [' || e.source !== window.opener', ''], 'P4'],
  ['messages go to every address', ['w.postMessage(msg, origin)', "w.postMessage(msg, '*')"], 'P2'],
  ['a second press while one is out', ['if (!c || S.busy) return;', 'if (!c) return;'], 'P5'],
  ['Fail needs no note', ["if (!note && result === 'FAIL')", 'if (false)'], 'P6'],
  ['the tab is not set', ["localStorage.setItem('rrv8.viewRole', s.to.role);", ''], 'P7'],
  ['the note is not kept', ['S.notes[id] = e.target.value; save();', 'S.notes[id] = e.target.value;'], 'P8'],
  ['every answer redraws', ['if (same) return;', ''], 'P10'],
  ['a check that names no screen has no link', ['if (!found.length) return [SCREENS[SCREENS.length - 1]];', ''], 'P3'],
  ['notes are not escaped', ['esc(S.state.notes)', 'S.state.notes'], 'P11']];
const realBoot = boot;
for (const [name, mutate, want] of ARMS) {
  // eslint-disable-next-line no-func-assign
  boot = (o) => realBoot(Object.assign({}, o, { mutate }));
  let ok; try { ok = T[want]()[0]; } catch (e) { ok = 'threw ' + e.message; }
  check('MUTATION: ' + name + ' turns ' + want + ' red', ok === false || ok === undefined, String(ok));
}
console.log(pass + ' ok, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
