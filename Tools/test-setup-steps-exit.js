/* test-setup-steps-exit.js -- the setup steps on V8's Home let an administrator out (UI-290).
 *
 *   node Tools/test-setup-steps-exit.js
 *
 * WHY THIS EXISTS. On 2026-12-24 the owner signed in on QA, whose team is one person, and could not reach
 * "Here's your day" or its AI plan link: Home shows the setup steps instead while the team is one person or
 * none. "I'll do this later" only moved to the next step, and Finish reloaded Home, which counted the team
 * again and brought the steps back. A customer with a single administrator was stuck there for good.
 *
 * This slices the REAL functions and the REAL click handlers out of home.html, clicks the buttons, then loads
 * the page again with the same browser storage. The last block puts the old handlers back IN MEMORY and
 * requires the steps to return, so the checks above are shown to be live.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'RRV8', 'home.html'), 'utf8').replace(/\r\n/g, '\n');

let failures = 0;
function check(name, got, want) {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g === w) { console.log('  ok   ' + name); return; }
    failures++;
    console.log('  FAIL ' + name + '\n         got  ' + g + '\n         want ' + w);
}

/** A top-level function of the page script: from its line to the first line that is just "  }". */
function fn(name) {
    const at = html.indexOf('\n  function ' + name + '(');
    if (at < 0) throw new Error('function ' + name + ' not found in home.html');
    const firstLine = html.slice(at + 1, html.indexOf('\n', at + 1));
    if (/\}\s*$/.test(firstLine)) return firstLine;
    return html.slice(at + 1, html.indexOf('\n  }\n', at) + 4);
}
/** The buttons' own wiring: from the Next handler to the Later handler. */
function handlers() {
    const from = html.indexOf("    $('wzNext').addEventListener(");
    const later = html.indexOf("    $('wzLater').addEventListener(", from);
    if (from < 0 || later < 0) throw new Error('the setup buttons are not wired in home.html');
    return html.slice(from, html.indexOf('\n', later));
}
const FNS = ['activeDb', '_instanceDbs', '_setupLater', '_setupDbKey', 'setupPutAway', 'putSetupAway', 'checkFirstRun'];

const DEMO3 = { uuid: 'u-3', n: 'Demo3', t: { adm: true } }, DEMO1 = { uuid: 'u-1', n: 'Demo1', t: { adm: true } };

/** One load of Home. Returns what the administrator sees: 'steps' or 'home'. */
async function load(opt) {
    const store = opt.store, clicks = {}, nav = [];
    const sb = {
        console, JSON, Promise,
        localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
        $: id => ({ addEventListener: (ev, f) => { clicks[id] = f; } }),
        isAdmin: () => opt.admin !== false,
        rrFetch: () => opt.fail ? Promise.reject(new Error('offline')) : Promise.resolve(opt.team),
        paintTeamHealth: () => {}, renderRoleView: () => {}, renderWizard: () => {},
        WZ_STEPS: [{}, {}], location: {}
    };
    Object.defineProperty(sb.location, 'href', { set: v => nav.push(v), get: () => 'home.html' });
    sb.window = sb;
    sb.RR_SESSION = { dbs: opt.dbs || [DEMO3, DEMO1], activeDbIndex: opt.active || 0 };
    vm.createContext(sb);
    vm.runInContext('var _firstRun = null, FORCE_FIRSTRUN = ' + !!opt.force + ', _wzStep = 0;\n'
        + FNS.map(fn).join('\n') + '\n' + (opt.fns || '') + '\n' + (opt.handlers || handlers()), sb, { filename: 'home.html:setup' });
    sb.checkFirstRun();
    await new Promise(r => setImmediate(r));
    return {
        sees: () => (sb._firstRun === true ? 'steps' : 'home'),
        click: id => clicks[id]({ preventDefault: () => {} }),
        step: () => sb._wzStep, nav
    };
}

const ONE = [{ email: 'a@example.test' }], TWO = ONE.concat([{ email: 'b@example.test' }]);

(async function () {
    console.log('=== a team of one ===');
    let store = {};
    let p = await load({ store, team: ONE });
    check('the setup steps show first', p.sees(), 'steps');
    p.click('wzLater');
    check('"I\'ll do this later" shows Home at once', p.sees(), 'home');
    check('and still does after the page loads again', (await load({ store, team: ONE })).sees(), 'home');
    check('and on the other database of the same sign-in', (await load({ store, team: ONE, active: 1 })).sees(), 'home');
    check('a database this browser has not put away still shows them',
        (await load({ store, team: ONE, dbs: [{ uuid: 'u-9', n: 'Demo3', t: { adm: true } }] })).sees(), 'steps');

    console.log('=== Next, Next, Finish ===');
    store = {};
    p = await load({ store, team: ONE });
    p.click('wzNext'); check('Next only moves on', [p.sees(), p.step()], ['steps', 1]);
    p.click('wzBack'); check('Back goes back', p.step(), 0);
    p.click('wzNext'); p.click('wzNext');
    p.click('wzNext');
    check('Finish shows Home without reloading', [p.sees(), p.nav.length], ['home', 0]);
    check('and still does after the page loads again', (await load({ store, team: ONE })).sees(), 'home');

    console.log('=== unchanged ===');
    check('nobody on the team yet: steps', (await load({ store: {}, team: [] })).sees(), 'steps');
    check('two people: Home, nothing to put away', (await load({ store: {}, team: TWO })).sees(), 'home');
    check('the team could not be read: Home', (await load({ store: {}, fail: true })).sees(), 'home');
    check('not an administrator: never the steps', (await load({ store: {}, team: ONE, admin: false, force: true })).sees(), 'home');
    check('unreadable storage does not break Home', (await load({ store: { 'rrv8.setupLater': '{oops' }, team: ONE })).sees(), 'steps');
    p = await load({ store: {}, team: TWO, force: true });
    check('?firstrun=1 still previews them', p.sees(), 'steps');
    p.click('wzLater'); check('and the preview can be closed', p.sees(), 'home');

    console.log('=== MUTATION: the old buttons must be caught ===');
    const old = "$('wzNext').addEventListener('click', function (e) { e.preventDefault(); if (_wzStep >= WZ_STEPS.length) "
        + "{ window.location.href = 'home.html'; return; } _wzStep++; renderWizard(); });\n"
        + "$('wzLater').addEventListener('click', function () { _wzStep++; renderWizard(); });";
    store = {};
    p = await load({ store, team: ONE, handlers: old });
    p.click('wzLater'); check('old "later" leaves the steps up', p.sees(), 'steps');
    p.click('wzNext'); p.click('wzNext');
    check('old Finish reloads into the steps again', [p.nav.length, (await load({ store, team: ONE })).sees()], [1, 'steps']);

    console.log(failures === 0 ? 'test-setup-steps-exit.js PASSED' : 'test-setup-steps-exit.js FAILED (' + failures + ')');
    process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('FAIL ' + (e && e.stack || e)); process.exit(1); });
