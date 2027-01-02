/*
 * RRV8/qa-checks.js -- QA's manual checks of a bundle, as a side panel in the app (VLC-480).
 *
 * Owner 2026-12-24: "Instead of having the checklist in the band detail, can it be a sidebar in the app when the app
 * button is clicked? Also can there be a navigation button or link to the screen that needs to be checked?"
 *
 * WHO SEES IT. Only a window that VALC's App Approval page (/valc/releases) opened with its App button, on an environment whose VALC is
 * QA's. Everyone else has no opener, or one that never answers, and this file draws nothing.
 *
 * V8 RECORDS NOTHING ITSELF. The tester signs in here as different users, none of whom may record a check. So the panel
 * asks the Releases page that opened it, by window message, and that page posts the result with the operator's own VALC
 * session (templates/releases.html, "VLC-480"). Both sides name the other's origin on every message they send and drop
 * any message from another one; VALC's origin is this environment's own `valcConsole` (or `valcBase`, where one address
 * serves both, as on the dev box), never something a link can say.
 *
 *   V8 -> VALC   { rr: 'qa-checks', type: 'hello' }
 *                { rr: 'qa-checks', type: 'record', bundle, check, result: 'PASS'|'FAIL', note, seq }
 *   VALC -> V8   { rr: 'qa-checks', type: 'state', state: { bundle, tag, notes, checks: [...], recorded, blocker } }
 *                { rr: 'qa-checks', type: 'saved', seq, ok, message }
 *
 * SCREENS. A check is a sentence, so the screen it is about is read from its words (SCREENS below): the names the app
 * and the checklist use. A check that names none opens Home, where every screen is reached from (owner 2027-01-01: "each
 * item with a link to the page that is supposed to be checked"), and "Go to a screen" at the foot lists them all.
 *
 * Kept in sessionStorage, so it follows this tab from screen to screen and through sign-in, and ends with the tab.
 */
(function () {
  'use strict';
  window.RRV8 = window.RRV8 || {};
  if (window.RRV8.qaChecks) return;

  // Home's tabs are not addresses: Home reads the role and the tab from these two keys (home.html _viewRole, _curSubView)
  // and falls back to what the user may open, so a tab the signed-in user has no right to is never forced.
  function tab(role, key) { return { page: 'home.html', role: role, tab: key }; }
  function page(p) { return { page: p }; }
  // Specific names first: once a name matches, its words are taken out, so "Transaction Variance" is not also
  // "Transactions". `say` is what the checklist and the release notes call the screen.
  var SCREENS = [
    { k: 'signin',   label: 'Sign in',              say: /\bsign(?:ing|s)?[ -]in\b|\blog(?:ging|s)?[ -]?in\b/i,               to: { page: '../login.html' } },
    { k: 'itx',      label: 'In Transit transactions', say: /\bin transit transactions?( details)?\b/i,                       to: page('transit-transactions.html') },
    { k: 'itroll',   label: 'In Transit item roll', say: /\bin transit item roll\b/i,                                         to: page('transit-asof.html') },
    { k: 'transit',  label: 'In Transit',           say: /\bin[ -]transit\b/i,                                                to: page('transit.html') },
    { k: 'txvar',    label: 'Transaction Variance', say: /\btransaction variances?\b/i,                                       to: tab('analyst', 'txvar') },
    { k: 'cardex',   label: 'Cardex Variance',      say: /\bcardex (?:variances?|drill(?:-?ins?)?)\b/i,                       to: page('inventory-cardex-variance.html') },
    { k: 'health',   label: 'Data Health',          say: /\bdata health\b/i,                                                  to: tab('analyst', 'work') },
    { k: 'batch',    label: 'Reports',              say: /\bbatch analysis\b|\breports tab\b/i,                               to: tab('analyst', 'rpt') },
    { k: 'audit',    label: 'Audit Center',         say: /\baudit center\b/i,                                                 to: tab('accountant', 'audit') },
    { k: 'accounts', label: 'Accounts',             say: /\baccounts (?:tab|page|screen)\b/i,                                 to: tab('accountant', 'account') },
    { k: 'onhand',   label: 'On Hand',              say: /\bon[ -]hand\b/i,                                                   to: tab('accountant', 'perpetual') },
    { k: 'rec',      label: 'Rec page',             say: /\brec(?:onciliation)? (?:page|screen|tab)\b|\boverview (?:tab|page)\b/i, to: tab('accountant', 'rec') },
    { k: 'arf',      label: 'Account Roll Forward', say: /\baccount roll[ -]?forward\b/i,                                     to: page('inventory-account-rollforward.html') },
    { k: 'asof',     label: 'Inventory As Of',      say: /\bas[ -]of (?:page|screen|report)\b|\binventory as of\b/i,          to: page('inventory-asof.html') },
    { k: 'tx',       label: 'Transactions',         say: /\btransactions\b/i,                                                 to: page('inventory-transactions.html') },
    { k: 'model',    label: 'Model DMAAI Review',   say: /\bmodel dmaai\b/i,                                                  to: page('accounting-model-review.html') },
    { k: 'users',    label: 'RR Team',              say: /\brr team\b/i,                                                      to: page('admin-users.html') },
    { k: 'lic',      label: 'Licensing',            say: /\blicensing\b/i,                                                    to: page('admin-companies.html') },
    { k: 'activity', label: 'Activity Log',         say: /\bactivity log\b/i,                                                 to: page('admin-activity-log.html') },
    { k: 'refresh',  label: 'Data Refresh',         say: /\bdata refresh\b/i,                                                 to: page('admin-data-refresh.html') },
    { k: 'trouble',  label: 'Troubleshooting',      say: /\btroubleshooting\b/i,                                              to: page('admin-troubleshooting.html') },
    { k: 'reloadgl', label: 'Reload GL',            say: /\breload(?:ing)? gl\b/i,                                            to: page('admin-reload-gl.html') },
    { k: 'reloadcx', label: 'Reload Cardex',        say: /\breload(?:ing)? cardex\b/i,                                        to: page('admin-reload-cardex.html') },
    { k: 'fiscal',   label: 'Fiscal Period',        say: /\bfiscal period\b/i,                                                to: page('admin-fiscal-period.html') },
    { k: 'purge',    label: 'Purge Old Data',       say: /\bpurg(?:e|ing)\b/i,                                                to: page('admin-purge-data.html') },
    { k: 'pwd',      label: 'Complex Passwords',    say: /\bcomplex passwords?\b/i,                                           to: page('admin-complex-passwords.html') },
    { k: 'aiadmin',  label: 'AI Assistant',         say: /\bai assistant\b/i,                                                 to: page('admin-claude-assistant.html') },
    // Last: the release notes the app shows (What's new) are on Home, and most screens are reached from it.
    { k: 'home',     label: 'Home',                 say: /\bhome\b|\brelease notes?\b|\bwhat['’]s new\b/i,                    to: page('home.html') }
  ];
  var MAX_LINKS = 2;
  /** The screens a check's words name, in the order it names them, at most two. */
  function screensIn(text) {
    var left = String(text || ''), found = [];
    SCREENS.forEach(function (s) {
      var m = s.say.exec(left);
      if (!m) return;
      found.push({ at: m.index, s: s });
      // Same length, so the places of the names still to come do not move.
      left = left.slice(0, m.index) + new Array(m[0].length + 1).join('_') + left.slice(m.index + m[0].length);
    });
    if (!found.length) return [SCREENS[SCREENS.length - 1]];     // Home
    return found.sort(function (a, b) { return a.at - b.at; }).slice(0, MAX_LINKS).map(function (f) { return f.s; });
  }

  // ---------------------------------------------------------------------------------------------- how to do a check
  // Owner 2027-01-02, working QA's list: "Instructions should be more detailed." A check is one sentence written for the
  // bundle; these are the steps for it: who to sign in as, what to press, what a pass looks like. The first whose words
  // match wins. A check none of them knows gets steps made from the screen it names, so no check is ever without any.
  // Button and tab names here are the app's own: test-vlc480-qa-checks-panel.js looks each one up in the page it is on.
  var ANGIE = 'Sign in as angie@rrdemo.com (Accountant).', ANDY = 'Sign in as andy@rrdemo.com (Analyst).';
  var EACH = 'Press the database button at the bottom of Home, pick the next database, and look again.';
  var HOW = [
    { say: /new version by itself|saved files|clear (?:your )?(?:browser|cache)/i, steps: [
      'Look at the bottom left corner of this page. It says UI version and a number.',
      'In VALC, open App Approval. Roll out says which V8 UI the RR app runs.'],
      pass: 'The two numbers are the same, and you did not clear the browser to get there.' },
    { say: /\bsign in\b.*\bhome\b/i, steps: [
      ANGIE, 'Wait for Home to load. The bar at the top names the database.', EACH],
      pass: 'On every database, the chart has bars and each company shows its amounts.' },
    { say: /\bexcel\b.*\brec\b|\brec\b.*\bexcel\b/i, steps: [
      ANGIE, 'On Home, open the Accounts tab and press the arrow beside an account with an orange amount.',
      'Press Manual JEs or Transactions, whichever is not zero. A window opens.',
      'At the bottom of the window, press Export to Excel. Open the file.'],
      pass: 'Excel opens it with no error, and it has the rows the window shows.' },
    { say: /\brec(?:onciliation)? page\b/i, steps: [
      ANGIE, 'Open the Overview tab on Home.', 'In the chart, click the last month on the right.', EACH],
      pass: 'On every database, each company shows a GL Balance and an Inventory amount for that month.' },
    { say: /\bcardex drill/i, steps: [
      ANDY, 'On Home, open the Cardex Variance tab.', 'Under Variance Items, click an item. Its page opens.',
      'Under Item position, press the eye on a row.'],
      pass: 'A Cardex detail window opens and lists transactions.' },
    { say: /\bdmaais?\b/i, steps: [
      ANDY, 'On Home, open the Transaction Variance tab and open a card. The Transactions page opens with rows.',
      'Look at the Variance Analyzer bar. It starts with Analyzing.'],
      pass: 'It settles on a result. It fails if it says DMAAI setup could not be read.' },
    { say: /\bui commit\b/i, steps: [
      'Look at the bottom left corner of this page for the UI version.', 'Write that version in the note.'],
      pass: 'The note has the version.' }
  ];
  function howTo(c) {
    var text = String(c.text || '');
    for (var i = 0; i < HOW.length; i++) if (HOW[i].say.test(text)) return HOW[i];
    var s = screensIn(text)[0], who = s.to.role === 'analyst' ? ANDY : s.to.role === 'accountant' ? ANGIE
      : /^admin-/.test(s.to.page) ? 'Sign in as arthur@rrdemo.com (Administrator).' : 'Sign in as someone who uses this screen.';
    return { steps: [who, 'Press Open ' + s.label + ', or go there from Home.', 'Do what the check describes.'],
      pass: 'The screen does what the check says, with no error.' };
  }
  /** Open on the first check still to do; the rest are a press away. A tester's own press wins. */
  function howOpen(c) {
    if (String(c.id) in S.how) return S.how[c.id];
    var first = (S.state.checks || []).filter(function (x) { return !x.result; })[0];
    return !!first && first.id === c.id;
  }
  function howHtml(c) {
    var id = String(c.id), open = howOpen(c), h = howTo(c);
    return '<button type="button" class="qa-how" data-qa-how="' + esc(id) + '" aria-expanded="' + open + '">How to check</button>'
      + (open ? '<ol class="qa-steps">' + h.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>'
        + '<p class="qa-pass"><b>Pass if:</b> ' + esc(h.pass) + '</p>' : '');
  }

  var KEY = 'rrv8.qaChecks';               // { open, state, notes: { checkId: text } }
  var ANSWER_MS = 4000;                    // how long the Releases page has to answer before the panel says it did not
  var SAVE_MS = 20000;                     // a record is written to VALC's database, so it gets longer
  var me = document.currentScript && document.currentScript.src || '';
  var BASE = me ? me.slice(0, me.lastIndexOf('/') + 1) : '';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function valcOrigin() {
    try {
      var b = window.RRENV && (window.RRENV.get('valcConsole') || window.RRENV.get('valcBase'));
      return b ? new URL(b).origin : null;
    } catch (_) { return null; }
  }
  function load() { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (_) { return null; } }
  function save() { try { sessionStorage.setItem(KEY, JSON.stringify({ open: S.open, state: S.state, notes: S.notes })); } catch (_) {} }
  function valc() { try { return window.opener && !window.opener.closed ? window.opener : null; } catch (_) { return null; } }

  var kept = null, S = { open: true, state: null, notes: {}, how: {}, ask: null, lost: null, busy: null, err: {} };
  var origin = null, seq = 0, helloTimer = null, saveTimer = null, drawer = null, pill = null;

  function send(msg) {
    var w = valc();
    if (!w || !origin) return false;
    msg.rr = 'qa-checks';
    try { w.postMessage(msg, origin); return true; } catch (_) { return false; }
  }
  function hello() {
    clearTimeout(helloTimer);
    if (!send({ type: 'hello' })) { lost(); return; }
    helloTimer = setTimeout(lost, ANSWER_MS);
  }
  /** The Releases page is closed, on another page, or not QA's. Said only where the panel has already been drawn. */
  function lost() {
    if (!S.state) return;
    S.lost = valc()
      ? 'VALC’s App Approval page is not answering. Open App Approval in the VALC tab again, then press Try again.'
      : 'The VALC tab that opened this one is closed. Open Releases in VALC and press App there.';
    paint();
  }

  function onMessage(e) {
    var d = e.data;
    if (!d || d.rr !== 'qa-checks' || e.origin !== origin || e.source !== window.opener) return;
    if (d.type === 'state') {
      clearTimeout(helloTimer);
      if (!d.state || !Array.isArray(d.state.checks)) return;
      if (S.state && S.state.tag !== d.state.tag) { S.notes = {}; S.err = {}; S.how = {}; }   // another bundle: its notes are its own
      // Coming back to this tab asks again (start). The same answer must not redraw the panel: it would replace the
      // button under the click that brought the tester back.
      var same = drawer && !S.lost && JSON.stringify(S.state) === JSON.stringify(d.state);
      S.state = d.state; S.lost = null;
      if (same) return;
      save(); mount(); paint();
    } else if (d.type === 'saved' && S.busy && d.seq === S.busy.seq) {
      clearTimeout(saveTimer);
      var id = S.busy.check;
      S.busy = null;
      if (d.ok) { delete S.notes[id]; delete S.err[id]; } else S.err[id] = d.message || 'VALC did not record it.';
      save(); paint();
    }
  }

  var RESULT = 'result';                   // S.busy and S.err hold a check's id, or this
  function record(id, result) {
    var c = (S.state.checks || []).filter(function (x) { return String(x.id) === id; })[0];
    if (!c || S.busy) return;
    var note = String(S.notes[id] || '').trim();
    // The server refuses both of these too; said here at once, beside the note box.
    if (!note && result === 'FAIL') { S.err[id] = 'Say what you saw in the note, then press Fail.'; paint(id); return; }
    if (!note && c.noteRequired) { S.err[id] = 'This check needs a note to pass.'; paint(id); return; }
    delete S.err[id];
    ask({ type: 'record', bundle: S.state.bundle, check: c.id, result: result, note: note }, id);
  }
  /** Asks VALC to record one thing. One at a time, and it is told when VALC does not answer. */
  function ask(msg, id) {
    S.busy = { check: id, seq: ++seq, result: msg.result };
    msg.seq = seq;
    if (!send(msg)) { S.busy = null; lost(); return; }
    saveTimer = setTimeout(function () {
      if (!S.busy) return;
      S.busy = null;
      S.err[id] = 'VALC has not answered, so this may not be recorded. Press Try again to read what it holds.';
      lost();
    }, SAVE_MS);
    paint();
  }

  // ------------------------------------------------------------------------------------------------ going to a screen
  function hrefOf(to) { return BASE + to.page; }
  function samePage(to) {
    try { return new URL(hrefOf(to), location.href).pathname === location.pathname; } catch (_) { return false; }
  }
  /** The tab Home is showing, as Home keeps it; a screen with no tab is "here" by its page alone. */
  function here(s) {
    if (!samePage(s.to)) return false;
    if (!s.to.tab) return true;
    try {
      return localStorage.getItem('rrv8.viewRole') === s.to.role
        && (JSON.parse(localStorage.getItem('rrv8.subview') || '{}') || {})[s.to.role] === s.to.tab;
    } catch (_) { return false; }
  }
  function go(key) {
    var s = SCREENS.filter(function (x) { return x.k === key; })[0];
    if (!s) return;
    if (s.to.tab) {
      try {
        var o = JSON.parse(localStorage.getItem('rrv8.subview') || '{}') || {};
        o[s.to.role] = s.to.tab;
        localStorage.setItem('rrv8.viewRole', s.to.role);
        localStorage.setItem('rrv8.subview', JSON.stringify(o));
      } catch (_) {}
    }
    save();
    if (samePage(s.to)) nav.reload(); else nav.to(hrefOf(s.to));
  }
  var nav = { to: function (u) { window.location.href = u; }, reload: function () { window.location.reload(); } };

  // ------------------------------------------------------------------------------------------------------- the panel
  // Its own styles, added only where the panel is drawn, so a customer's page carries none of them. The geometry is the
  // help drawer's and the AI panel's (ai-launcher.css): same width, same edge, the page reflowing beside it.
  var CSS =
    'html.qa-open body{padding-right:var(--help-panel-w,400px)}' +
    'html.qa-open .modal-backdrop,html.qa-open .je-modal,html.qa-open .pv-modal{right:var(--help-panel-w,400px)}' +
    'html.qa-open .home-actions{right:var(--help-panel-w,400px)}' +
    'html.qa-open .rr-ai-launch.is-float{right:calc(var(--help-panel-w,400px) + 22px)}' +
    '.qa-drawer{position:fixed;top:0;right:0;height:100%;width:var(--help-panel-w,400px);max-width:100vw;box-sizing:border-box;' +
      'background:#fff;color:#273246;border-left:1px solid #dfe4ec;box-shadow:-8px 0 28px -12px rgba(20,32,55,.22);z-index:2001;' +
      'display:flex;flex-direction:column;font:13px/1.5 "Open Sans",sans-serif;text-align:left}' +
    '.qa-drawer[hidden],.qa-pill[hidden]{display:none}.qa-drawer *{box-sizing:border-box}' +
    '.qa-head{display:flex;align-items:center;gap:10px;padding:12px 16px;background:#5a34c4;color:#fff;flex-shrink:0}' +
    '.qa-head b{font:700 15px "Source Sans 3",sans-serif;display:block}.qa-head small{font-size:11.5px;color:#fff;overflow-wrap:anywhere}' +
    '.qa-x{margin-left:auto;border:0;background:none;color:#fff;font-size:22px;line-height:1;cursor:pointer;padding:4px 8px;border-radius:6px}' +
    '.qa-x:hover{background:rgba(255,255,255,.16)}' +
    '.qa-sum{padding:8px 16px;background:#f6f8fb;border-bottom:1px solid #e6eaf0;flex-shrink:0;font-weight:600}' +
    '.qa-lost{margin:10px 16px 0;padding:8px 10px;border-radius:8px;background:#fdf1e3;color:#7a4300;border:1px solid #f0c896}' +
    '.qa-body{flex:1 1 auto;overflow-y:auto;padding:12px 16px}' +
    '.qa-notes{margin:0 0 12px;border:1px solid #e6eaf0;border-radius:8px;padding:8px 10px;background:#f6f8fb}' +
    '.qa-notes summary{cursor:pointer;font-weight:600}.qa-notes div{white-space:pre-wrap;margin-top:6px}' +
    '.qa-list{list-style:none;margin:0;padding:0}' +
    '.qa-list>li{border:1px solid #dfe4ec;border-radius:10px;padding:10px 12px;margin:0 0 10px}' +
    '.qa-list>li.is-PASS{background:#d3f0dc;border-color:#5fb37e;border-left:5px solid #2e8b57}' +
    '.qa-list>li.is-FAIL{background:#fbdcd9;border-color:#dc8a83;border-left:5px solid #b3372c}' +
    '.qa-how{border:0;background:none;padding:2px 0;margin:0 0 6px;color:#5a34c4;font:600 12.5px "Open Sans",sans-serif;cursor:pointer;text-decoration:underline}' +
    '.qa-how::before{content:"\\25B8";display:inline-block;width:14px}.qa-how[aria-expanded="true"]::before{content:"\\25BE"}' +
    '.qa-steps{margin:0 0 6px;padding-left:20px;list-style:decimal}.qa-steps li{margin:0 0 4px}.qa-list p.qa-pass{margin:0 0 10px}' +
    '.qa-list p{margin:0 0 8px;color:#1f2d4a}' +
    '.qa-row{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px;align-items:center}.qa-row:last-child{margin-bottom:0}' +
    '.qa-btn{border:1px solid #c9d1de;background:#fff;color:#1f2d4a;border-radius:8px;padding:5px 14px;font:600 12.5px "Open Sans",sans-serif;cursor:pointer}' +
    '.qa-btn:hover:not([disabled]){border-color:#5a34c4;color:#5a34c4}.qa-btn[disabled]{opacity:.55;cursor:default}' +
    '.qa-btn.is-go{color:#5a34c4;border-color:#cfc2f3;background:#f7f4ff}' +
    '.qa-btn:focus-visible,.qa-how:focus-visible,.qa-x:focus-visible,.qa-pill:focus-visible{outline:2px solid #5a34c4;outline-offset:2px}.qa-x:focus-visible{outline-color:#fff}' +
    '.qa-note{width:100%;border:1px solid #c9d1de;border-radius:8px;padding:6px 8px;font:12.5px "Open Sans",sans-serif;color:#273246;background:#fff}' +
    '.qa-err{color:#a4261d;font-size:12px;margin:0 0 8px}.qa-by{font-size:12px;color:#5a6479;overflow-wrap:anywhere}' +
    '.qa-res{font-weight:700}.is-PASS .qa-res{color:#175c31}.is-FAIL .qa-res{color:#96201a}' +
    '.qa-foot{padding:10px 16px;border-top:1px solid #e6eaf0;flex-shrink:0}.qa-foot select{width:100%;padding:6px 8px;border:1px solid #c9d1de;border-radius:8px;font:12.5px "Open Sans",sans-serif;background:#fff;color:#273246}' +
    '.qa-result{margin:0 0 10px}.qa-result p{margin:0 0 8px}.qa-btn.is-main{background:#5a34c4;border-color:#5a34c4;color:#fff}' +
    '.qa-btn.is-main:hover:not([disabled]){background:#4727a3;color:#fff}.qa-result>.is-main{width:100%;padding:8px 14px}' +
    '.qa-pill{position:fixed;right:0;top:40%;z-index:2000;border:0;border-radius:10px 0 0 10px;background:#5a34c4;color:#fff;' +
      'font:700 12.5px "Open Sans",sans-serif;padding:10px 12px;cursor:pointer;box-shadow:0 2px 8px rgba(31,45,74,.3)}' +
    'html.help-open .qa-pill,html.ai-open .qa-pill{right:var(--help-panel-w,400px)}' +
    '@media (max-width:900px){html.qa-open body{padding-right:0}html.qa-open .home-actions{right:0}html.qa-open .modal-backdrop,html.qa-open .je-modal,html.qa-open .pv-modal{right:0}' +
      '.qa-drawer{width:100%}html.help-open .qa-pill,html.ai-open .qa-pill{display:none}}';

  function mount() {
    if (drawer) return;
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    drawer = document.createElement('aside');
    drawer.className = 'qa-drawer'; drawer.id = 'js-qa-checks';
    drawer.setAttribute('role', 'complementary'); drawer.setAttribute('aria-label', 'Manual checks');
    pill = document.createElement('button');
    pill.type = 'button'; pill.className = 'qa-pill';
    pill.addEventListener('click', function () { setOpen(true); });
    document.body.appendChild(drawer); document.body.appendChild(pill);
    drawer.addEventListener('input', function (e) {
      var id = e.target.getAttribute('data-qa-note');
      if (id) { S.notes[id] = e.target.value; save(); }
    });
    drawer.addEventListener('change', function (e) { if (e.target.hasAttribute('data-qa-go')) go(e.target.value); });
    drawer.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.hasAttribute('data-qa-close')) setOpen(false);
      else if (b.hasAttribute('data-qa-again')) { S.lost = null; paint(); hello(); }
      else if (b.hasAttribute('data-qa-how')) {
        var hid = b.getAttribute('data-qa-how'), hc = (S.state.checks || []).filter(function (x) { return String(x.id) === hid; })[0];
        if (hc) { S.how[hid] = !howOpen(hc); paint(); }
      }
      else if (b.hasAttribute('data-qa-screen')) go(b.getAttribute('data-qa-screen'));
      else if (b.hasAttribute('data-qa-result')) onResult(b.getAttribute('data-qa-result'));
      else if (b.hasAttribute('data-qa-r')) record(b.getAttribute('data-c'), b.getAttribute('data-qa-r'));
    });
    // One side panel at a time (ai-launcher.js, Tools/help-sidebar.js): help or AI opening puts this one away for now.
    // The tab at the edge brings it back, and the next screen opens it again.
    window.addEventListener('rrv8:sidepanel', function (e) { if (e.detail && e.detail.panel !== 'qa' && S.open) hide(); });
    if (S.open) announce();
  }
  function announce() { try { window.dispatchEvent(new CustomEvent('rrv8:sidepanel', { detail: { panel: 'qa' } })); } catch (_) {} }
  var away = false;
  function hide() { away = true; paint(); }
  function setOpen(on) { away = false; S.open = on; if (on) announce(); save(); paint(); }

  function counts() {
    var c = { PASS: 0, FAIL: 0, open: 0, all: (S.state.checks || []).length };
    (S.state.checks || []).forEach(function (x) { if (x.result) c[x.result]++; else c.open++; });
    return c;
  }
  function checkHtml(c) {
    var id = String(c.id), off = S.busy || S.lost ? ' disabled' : '';
    var links = screensIn(c.text).map(function (s) {
      return here(s) ? '<span class="qa-by">You are on ' + esc(s.label) + '</span>'
        : '<button type="button" class="qa-btn is-go" data-qa-screen="' + s.k + '">Open ' + esc(s.label) + '</button>';
    }).join('');
    var h = '<li data-qa-check="' + esc(id) + '" class="' + (c.result ? 'is-' + esc(c.result) : '') + '"><p>' + esc(c.text) + '</p>'
      + (links ? '<div class="qa-row">' + links + '</div>' : '');
    if (c.result) {
      return h + '<div class="qa-by"><span class="qa-res">' + (c.result === 'PASS' ? '&#10003; Pass' : '&#10007; Fail') + '</span> ' + esc(c.checkedBy || '')
        + (c.note ? ': ' + esc(c.note) : '') + '</div></li>';
    }
    if (S.state.recorded) return h + '<div class="qa-by">Not checked</div></li>';
    var mine = S.busy && S.busy.check === id;
    return h + howHtml(c) + '<div class="qa-row"><input type="text" class="qa-note" maxlength="1000" data-qa-note="' + esc(id) + '" value="' + esc(S.notes[id] || '')
      + '" placeholder="' + (c.noteRequired ? 'Note (needed)' : 'Note (needed for a fail)') + '" aria-label="Note for: ' + esc(c.text) + '"></div>'
      + (S.err[id] ? '<p class="qa-err" role="alert">' + esc(S.err[id]) + '</p>' : '')
      + '<div class="qa-row"><button type="button" class="qa-btn" data-qa-r="PASS" data-c="' + esc(id) + '"' + off + '>Pass</button>'
      + '<button type="button" class="qa-btn" data-qa-r="FAIL" data-c="' + esc(id) + '"' + off + '>Fail</button>'
      + (mine ? '<span class="qa-by" role="status">Recording…</span>' : '') + '</div></li>';
  }
  function sumText(c) {
    if (S.state.recorded) return 'QA ' + S.state.recorded + ' is recorded for this bundle.';
    var t = (c.PASS + c.FAIL) + ' of ' + c.all + ' done' + (c.FAIL ? ', ' + c.FAIL + ' failed' : '') + '.';
    // The Releases page's own rule (ReleaseQaService.recordBlocker): no blocker means the result can be recorded.
    return S.state.blocker ? t : t + (S.state.result ? ' Record QA’s result below.' : ' Record QA’s result on VALC’s App Approval page.');
  }
  // UI-295 (owner 2027-01-02, of Record on App Approval): "It may be better if the button was at the bottom of the
  // checklist". VALC says what it would record (state.result, VLC-547) and does the recording. An older VALC sends no
  // result, and the line above still sends the tester to its page. Asked twice, here: it cannot be changed afterwards.
  function resultHtml() {
    var r = S.state.result;
    if (S.state.recorded || S.state.blocker || !r) return '';
    var mine = S.busy && S.busy.check === RESULT, off = S.busy || S.lost || S.state.hold ? ' disabled' : '';
    return '<div class="qa-result">' + (S.err[RESULT] ? '<p class="qa-err" role="alert">' + esc(S.err[RESULT]) + '</p>' : '')
      + (S.state.hold ? '<p class="qa-by">' + esc(S.state.hold) + '</p>' : '')
      + (mine ? '<span class="qa-by" role="status">Recording QA’s result…</span>'
        : S.ask === r ? '<p>Record QA ' + esc(r) + ' for ' + esc(S.state.tag) + '? It cannot be changed afterwards.</p>'
          + '<div class="qa-row"><button type="button" class="qa-btn is-main" data-qa-result="yes"' + off + '>Record ' + esc(r) + '</button>'
          + '<button type="button" class="qa-btn" data-qa-result="no">Not yet</button></div>'
        : '<button type="button" class="qa-btn is-main" data-qa-result="ask"' + off + '>Record QA’s result (' + esc(r) + ')</button>') + '</div>';
  }
  function onResult(what) {
    if (S.busy) return;
    if (what !== 'yes') { S.ask = what === 'ask' ? S.state.result : null; delete S.err[RESULT]; paint(); return; }
    if (!S.ask || S.ask !== S.state.result) return;
    S.ask = null; delete S.err[RESULT];
    ask({ type: 'result', bundle: S.state.bundle, result: S.state.result }, RESULT);
  }
  function paint(focusNote) {
    if (!drawer || !S.state) return;
    var show = S.open && !away, c = counts();
    document.documentElement.classList.toggle('qa-open', show);
    drawer.hidden = !show; pill.hidden = show;
    pill.textContent = 'Checks ' + (c.PASS + c.FAIL) + '/' + c.all;
    pill.setAttribute('aria-label', 'Open the manual checks, ' + (c.PASS + c.FAIL) + ' of ' + c.all + ' done');
    if (!show) return;
    // Where the tester was: the list's scroll and the note being typed survive a repaint.
    var body = drawer.querySelector('.qa-body'), top = body ? body.scrollTop : 0, a = document.activeElement;
    var at = focusNote || (a && drawer.contains(a) && a.getAttribute('data-qa-note')), sel = at && a && a.selectionStart;
    drawer.innerHTML = '<div class="qa-head"><div><b>Manual checks</b><small>' + esc(S.state.tag) + (window.RRVERSION ? '<br>' + esc(window.RRVERSION.label()) : '') + '</small></div>'
      + '<button type="button" class="qa-x" data-qa-close aria-label="Close the manual checks">&times;</button></div>'
      + '<div class="qa-sum" role="status">' + esc(sumText(c)) + '</div>'
      + (S.lost ? '<div class="qa-lost" role="alert">' + esc(S.lost) + (valc() ? ' <button type="button" class="qa-btn" data-qa-again>Try again</button>' : '') + '</div>' : '')
      + '<div class="qa-body">'
      + (S.state.notes ? '<details class="qa-notes"><summary>Release notes from Dev</summary><div>' + esc(S.state.notes) + '</div></details>' : '')
      + '<ul class="qa-list">' + S.state.checks.map(checkHtml).join('') + '</ul></div>'
      + '<div class="qa-foot">' + resultHtml() + '<select data-qa-go aria-label="Go to a screen"><option value="">Go to a screen…</option>'
      + SCREENS.slice().sort(function (x, y) { return x.label < y.label ? -1 : 1; }).map(function (s) {
          return '<option value="' + s.k + '">' + esc(s.label) + '</option>'; }).join('') + '</select></div>';
    drawer.querySelector('.qa-body').scrollTop = top;
    if (at) {
      var n = drawer.querySelector('[data-qa-note="' + at.replace(/["\\]/g, '') + '"]');
      if (n) { n.focus({ preventScroll: true }); if (typeof sel === 'number') { try { n.setSelectionRange(sel, sel); } catch (_) {} } }
    }
  }

  function start() {
    if (window.top !== window.self) return;
    kept = load();
    origin = valcOrigin();
    if (!origin || (!valc() && !kept)) return;       // a customer's window: nothing opened it
    if (kept && kept.state) {
      S.open = kept.open !== false; S.state = kept.state; S.notes = kept.notes || {};
      mount(); paint();
    }
    window.addEventListener('message', onMessage);
    // Back on this tab: the Releases page may have moved on (another tester's result, a new bundle).
    window.addEventListener('focus', function () { if (S.state && !S.busy) hello(); });
    hello();
  }

  window.RRV8.qaChecks = { screensIn: screensIn, SCREENS: SCREENS, howTo: howTo, HOW: HOW, nav: nav, start: start };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
