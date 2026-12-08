/* test-login-reset-session.js -- VLC-336: a completed reset signs in as the reset account, not as whoever was here.
 *
 *   node Tools/test-login-reset-session.js
 *
 * Owner, 2026-12-08, practice walk step 18: "Opening the app prompted me for a new password. After I entered it the
 * log in was still mine." Measured in VALC: the practice administrator's password was set (token consumed 12:29:15Z),
 * and she never signed in (users.last_login_at empty); the only sign-in was the operator's own, earlier. login.html
 * sent a completed reset to login.html?reason=reset-done, whose load check resumes any stored administrator token
 * straight to Home. The token in that browser was the operator's.
 *
 * Runs the SHIPPED inline script of login.html on top of the real config.js block (the harness of
 * test-login-autofill-sso.js), with a localStorage that persists between the two page loads:
 *
 *   R1  reset submitted: the stored session is gone, and the reset account's email (from VALC) is the pre-fill
 *   R2  the reset-done page that follows stays on sign-in, with that email in the field
 *   R3  an older VALC (no email in the answer): the previous person's email is NOT left in the field
 *   R4  CONTROL: the same reset-done load with a stored administrator token does go to Home (the check is real)
 *   R5  MUTATION ARM: without the new call, the stored token survives the reset and reset-done goes Home (the defect)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const LOGIN = fs.readFileSync(path.join(ROOT, 'login.html'), 'utf8');
const configSrc = fs.readFileSync(path.join(ROOT, 'RRV8', 'config.js'), 'utf8');

let failures = 0;
function check(ok, name, detail) {
  if (!ok) failures++;
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name + (ok || !detail ? '' : '\n        ' + detail));
}

// An administrator token for the operator: isAdminToken() reads dbs[].t.adm from the payload.
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const OPERATOR_TOKEN = b64({ alg: 'HS256' }) + '.' + b64({ sub: 'operator@getgsi.com', dbs: [{ id: 1, t: { adm: true } }] }) + '.sig';
const OPERATOR = 'operator@getgsi.com';
const ADMIN = 'sofia.bianchi@mauromfg.example.com';

function storage(initial) {
  const m = Object.assign({}, initial);
  return { m, getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } };
}

function bootLogin(src, search, ls, resetAnswer, rulesAnswer) {
  const store = {};
  function el(id) {
    const e = {
      id, value: '', textContent: '', innerHTML: '', hidden: false, disabled: false, _attrs: {}, _cls: new Set(),
      _on: {},
      classList: {
        add(c) { e._cls.add(c); }, remove(c) { e._cls.delete(c); },
        toggle(c, f) { const on = (f === undefined) ? !e._cls.has(c) : !!f; on ? e._cls.add(c) : e._cls.delete(c); return on; },
        contains(c) { return e._cls.has(c); }
      },
      setAttribute(k, v) { e._attrs[k] = v; }, getAttribute(k) { return e._attrs[k]; },
      addEventListener(t, fn) { (e._on[t] = e._on[t] || []).push(fn); }, removeEventListener() {},
      focus() {}, select() {}, appendChild() {}, removeChild() {}, remove() {}, insertAdjacentHTML() {},
      closest() { return null; }, querySelector() { return el('q'); }, querySelectorAll() { return []; }, style: {},
      fire(t, ev) { return Promise.all((e._on[t] || []).map((fn) => fn(Object.assign({ preventDefault() {}, target: e }, ev || {})))); }
    };
    return e;
  }
  const doc = {
    getElementById(id) { return store[id] || (store[id] = el(id)); },
    querySelector() { return el('qs'); }, querySelectorAll() { return []; },
    createElement() { return el('created'); }, addEventListener() {},
    body: el('body'), documentElement: el('html'), execCommand() {}, title: '', readyState: 'complete'
  };
  const fetched = [];
  const ctx = {};
  ctx.window = ctx;
  ctx.document = doc;
  ctx.console = { log() {}, warn() {}, error() {} };
  ctx.navigator = { onLine: true, userAgent: 'test', clipboard: null };
  ctx.location = { search, href: 'http://localhost:8765/login.html' + search, protocol: 'http:', host: 'localhost:8765', replace() {} };
  ctx.localStorage = ls;
  ctx.sessionStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
  ctx.URLSearchParams = URLSearchParams; ctx.URL = URL; ctx.atob = atob;
  ctx.AbortController = function () { this.signal = {}; this.abort = function () {}; };
  ctx.setTimeout = setTimeout; ctx.clearTimeout = clearTimeout; ctx.setInterval = () => 0; ctx.clearInterval = () => {};
  ctx.addEventListener = () => {};
  ctx.fetch = (u, opts) => {
    u = String(u); fetched.push({ url: u, method: (opts && opts.method) || 'GET' });
    const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
    if (/\/api\/v1\/auth\/reset-password$/.test(u)) return json(200, resetAnswer);
    if (/reset-password\/rules/.test(u)) return json(200, rulesAnswer || { complexPasswordRequired: false });
    if (/sso-discovery/.test(u)) return json(200, { sso: false });
    if (/\/api\/v1\/auth\/login$/.test(u)) return json(200, { token: OPERATOR_TOKEN, mustChangePassword: true });
    return json(200, {});
  };
  vm.createContext(ctx);
  const s = configSrc.indexOf('window.RR_CONFIG = {'), e = configSrc.indexOf('window.RRDB = (function ()');
  new vm.Script(configSrc.slice(s, e), { filename: 'config.js' }).runInContext(ctx);
  const inline = [];
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(src))) inline.push(m[1]);
  new vm.Script(inline[inline.length - 1], { filename: 'login.html-inline' }).runInContext(ctx);
  const settle = () => new Promise((r) => setTimeout(r, 30));
  return { ctx, fetched, settle, get: (id) => store[id] };
}

const operatorSession = () => storage({
  'rrv8.token': OPERATOR_TOKEN, 'rrv8.viewMode': 'customer', 'rrv8.lastEmail': OPERATOR,
  'rrv8.sessionStart': '1', 'rrv8.lastActivity': '1', 'rrv8.viewRole': 'admin', 'rrv8.activeDb': 'RapidReconciler_Practice'
});

async function completeReset(src, ls, answer) {
  const b = bootLogin(src, '?resetKey=fresh-token', ls, answer);
  await b.settle();
  b.get('js-new-pw').value = 'N3w-Passw0rd!';
  b.get('js-confirm-pw').value = 'N3w-Passw0rd!';
  await b.get('js-change-form').fire('submit'); await b.settle();
  return b;
}
const wentHome = (b) => /RRV8\/home\.html$/.test(String(b.ctx.location.href));

(async function () {
  // R1 + R2 -- the owner's case.
  let ls = operatorSession();
  let b = await completeReset(LOGIN, ls, { message: 'Your password has been reset. You can now sign in.', email: ADMIN });
  check(b.fetched.some((f) => f.method === 'POST' && /\/auth\/reset-password$/.test(f.url)), 'R1 the reset was posted');
  check(b.ctx.location.href === 'login.html?reason=reset-done', 'R1 and the page goes to reset-done', 'href: ' + b.ctx.location.href);
  check(!('rrv8.token' in ls.m) && !('rrv8.viewMode' in ls.m) && !('rrv8.sessionStart' in ls.m) && !('rrv8.viewRole' in ls.m),
    'R1 the operator\'s stored session is gone', JSON.stringify(Object.keys(ls.m)));
  check(ls.m['rrv8.lastEmail'] === ADMIN, 'R1 the pre-fill is the reset account\'s email', 'lastEmail: ' + ls.m['rrv8.lastEmail']);
  check(ls.m['rrv8.activeDb'] === 'RapidReconciler_Practice', 'R1 the last database is kept, as sign-out keeps it');
  b = bootLogin(LOGIN, '?reason=reset-done', ls, {});
  await b.settle();
  check(!wentHome(b), 'R2 reset-done stays on sign-in (no resume to Home)', 'href: ' + b.ctx.location.href);
  check(b.get('js-email').value === ADMIN, 'R2 with the reset account\'s email in the field', 'email: ' + b.get('js-email').value);

  // R3 -- an older VALC answers without the email.
  ls = operatorSession();
  await completeReset(LOGIN, ls, { message: 'Your password has been reset. You can now sign in.' });
  check(!('rrv8.lastEmail' in ls.m) && !('rrv8.token' in ls.m), 'R3 older VALC: no session, and not the previous person\'s email',
    JSON.stringify(ls.m));

  // R4 -- CONTROL: the resume check itself.
  b = bootLogin(LOGIN, '?reason=reset-done', operatorSession(), {});
  await b.settle();
  check(wentHome(b), 'R4 CONTROL: a stored administrator token on reset-done goes Home (the harness can see the defect)',
    'href: ' + b.ctx.location.href);

  // R5 -- MUTATION ARM: the page as it was.
  const CALL = /^[ \t]*endStoredSessionAfterReset\(body\.email\);\r?\n/m;
  check(CALL.test(LOGIN), 'R5 MUTATION ARM: the call is present to remove');
  const OLD = LOGIN.replace(CALL, '');
  ls = operatorSession();
  await completeReset(OLD, ls, { message: 'x', email: ADMIN });
  b = bootLogin(OLD, '?reason=reset-done', ls, {});
  await b.settle();
  check(ls.m['rrv8.token'] === OPERATOR_TOKEN && wentHome(b),
    'R5 MUTATION ARM: without it the operator\'s token survives and reset-done goes Home (the defect)', 'href: ' + b.ctx.location.href);

  // R6 -- the owner's second report: "I can't tell who I am trying to sign in as."
  const accountShown = (b) => !b.get('js-change-account-field')._cls.has('is-hidden');
  if (!/<div class="field is-hidden" id="js-change-account-field">/.test(LOGIN)) throw new Error('HARNESS: the account field no longer starts hidden');
  const boot = (search, rules) => { const x = bootLogin(LOGIN, search, operatorSession(), {}, rules);
    x.ctx.document.getElementById('js-change-account-field')._cls.add('is-hidden'); return x; };   // before any answer lands
  b = boot('?resetKey=fresh-token', { complexPasswordRequired: false, email: ADMIN, displayName: 'Sofia Bianchi' });
  await b.settle();
  check(accountShown(b) && b.get('js-change-username').value === ADMIN,
    'R6 a reset link shows the account the password is for', 'shown ' + accountShown(b) + ', value ' + b.get('js-change-username').value);
  check(b.get('js-change-lede').textContent === 'Choose a new password for Sofia Bianchi (' + ADMIN + ').',
    'R6 and the lede names them', 'lede: ' + b.get('js-change-lede').textContent);
  check(/id="js-change-username" name="username" autocomplete="username" readonly/.test(LOGIN),
    'R6 the field is the read-only username the password manager files the new password under');

  // R7 -- CONTROL: an older VALC (no email in the rules answer) leaves the screen as it was.
  b = boot('?resetKey=fresh-token', { complexPasswordRequired: false });
  await b.settle();
  check(!accountShown(b) && b.get('js-change-lede').textContent === 'Choose a new password for your account.',
    'R7 CONTROL: no email from VALC, no account field and the old lede', 'lede: ' + b.get('js-change-lede').textContent);

  // R8 -- the forced change after a sign-in names the account typed.
  b = boot('', null);
  b.ctx.localStorage = storage({});
  b.get('js-email').value = ADMIN;
  b.get('js-pw').value = 'Temp-Passw0rd!';
  await b.get('js-login-form').fire('submit'); await b.settle();
  check(accountShown(b) && b.get('js-change-username').value === ADMIN,
    'R8 a forced change shows the account that signed in', 'shown ' + accountShown(b) + ', value ' + b.get('js-change-username').value);

  console.log('\nRESULT: ' + (failures ? failures + ' failed' : 'all passed'));
  process.exit(failures ? 1 : 0);
})();
