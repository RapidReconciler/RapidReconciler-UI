/* test-ui283-ai-launcher.js -- the AI launcher and its panel (UI-283, AI launcher step 4).
 *
 *   node Tools/test-ui283-ai-launcher.js
 *
 * WHAT IS UNDER TEST. RRV8/ai-launcher.js runs whole against a small fake DOM, with the real RRV8/ai-context.js under
 * it, so the panel's context line, suggestions and answers come from the registry it ships with. The help drawer's
 * side of "one panel at a time" is sliced out of Tools/help-sidebar.js and run with its page stubbed.
 *
 *   L1  placement: the bottom-right corner on every page, a [data-ai-host] bar or not (UI-285); a help "?" floating in
 *       that corner moves above it
 *   L2  opening: announces itself, reflows the page, shows the page, company and period, and the suggestions
 *   L3  one panel at a time: help opening closes it; Escape and the launcher close it
 *   L4  a question: echoed, "Thinking…", then the answer with its doc links and "What was sent"; a refusal shows its
 *       reason; a second question while one runs is not sent
 *   L5  UI-284: a typed question empties the box once it is asked (DAC-94, owner 2026-11-05: "the AI assistant
 *       question never clears"; test-ask-box-clears.js held this for the retired Ask boxes), and a [data-ai-open]
 *       tile (Home's entry modals) gets the launcher's icon and opens the panel
 *   L6  UI-285 (owner 2026-12-20, "Not all suggested questions need to call AI"): on a page that names its help doc,
 *       "What does this page do?" is a suggestion whose answer is that doc in the panel (the view the "?" opened),
 *       with no AI call; on a page with no doc the same question still goes to AI (the control)
 *   H1  help announces itself on both ways it opens, and closes when the AI panel opens
 *   P1  every V8 page loads the launcher and the registry; none hosts it in a bar (UI-285); Home and In Transit no
 *       longer carry the RR University pill
 *
 * MUTATION CONTROLS: the launcher joining a [data-ai-host] bar, or leaving a floating "?" in its corner, must turn L1 red; dropping its side-panel listener must turn
 * L3 red; help's openSrc not announcing must turn H1 red; the panel keeping a typed question must turn L5 red;
 * ai-context.js sending the help question to AI again must turn L6 red.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const LAUNCHER = read('RRV8/ai-launcher.js');
const CONTEXT = read('RRV8/ai-context.js');
const HELP = read('Tools/help-sidebar.js');

// ---- a fake DOM: enough for ai-launcher.js --------------------------------------------------------------------
function makeDom() {
  const listeners = { window: {}, document: {} };
  const on = (bag) => (t, f) => { (bag[t] = bag[t] || []).push(f); };
  const fire = (bag, t, e) => (bag[t] || []).slice().forEach((f) => f(e));
  function Node(tag) {
    this.tagName = String(tag).toUpperCase(); this.children = []; this.parentNode = null; this.attrs = {}; this.style = {};
    this.hidden = false; this._text = ''; this.innerHTML = ''; this._l = {}; this.className = '';
    const self = this;
    this.classList = {
      _set() { return new Set(String(self.className).split(/\s+/).filter(Boolean)); },
      add(...c) { const s = this._set(); c.forEach((x) => s.add(x)); self.className = [...s].join(' '); },
      remove(...c) { const s = this._set(); c.forEach((x) => s.delete(x)); self.className = [...s].join(' '); },
      contains(c) { return this._set().has(c); },
      toggle(c, on) { const want = on === undefined ? !this.contains(c) : !!on; if (want) this.add(c); else this.remove(c); return want; },
    };
  }
  Node.prototype.appendChild = function (c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; };
  Node.prototype.removeChild = function (c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; };
  Node.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); };
  Node.prototype.getAttribute = function (k) { return k in this.attrs ? this.attrs[k] : null; };
  Node.prototype.hasAttribute = function (k) { return k in this.attrs; };
  Node.prototype.addEventListener = function (t, f) { (this._l[t] = this._l[t] || []).push(f); };
  Node.prototype.dispatch = function (t, e) { (this._l[t] || []).forEach((f) => f(Object.assign({ preventDefault() {}, type: t }, e || {}))); };
  Node.prototype.focus = function () {};
  Node.prototype.scrollIntoView = function () {};
  Object.defineProperty(Node.prototype, 'textContent', { get() { return this._text; }, set(v) { this._text = String(v); this.children = []; } });
  const match = (n, sel) => sel[0] === '.' ? n.classList.contains(sel.slice(1)) : sel[0] === '[' ? n.hasAttribute(sel.slice(1, -1)) : n.tagName === sel.toUpperCase();
  Node.prototype.querySelectorAll = function (sel) { const out = []; (function walk(n) { n.children.forEach((c) => { if (match(c, sel)) out.push(c); walk(c); }); })(this); return out; };
  Node.prototype.querySelector = function (sel) { return this.querySelectorAll(sel)[0] || null; };

  const html = new Node('html'), body = new Node('body');
  html.appendChild(body);
  const document = {
    readyState: 'complete', title: 'Users — RapidReconciler', documentElement: html, body,
    createElement: (t) => new Node(t), createTextNode: (t) => { const n = new Node('#text'); n._text = String(t); return n; }, querySelector: (s) => html.querySelector(s), querySelectorAll: (s) => html.querySelectorAll(s),
    getElementById: (id) => html.querySelectorAll('*').find ? null : null,
    addEventListener: on(listeners.document),
  };
  const events = [];
  const window = {
    addEventListener: on(listeners.window),
    dispatchEvent: (e) => { events.push(e); fire(listeners.window, e.type, e); return true; },
  };
  return { Node, html, body, document, window, events, fireDoc: (t, e) => fire(listeners.document, t, e) };
}

function boot(opts) {
  opts = opts || {};
  const d = makeDom();
  // A page that still names a bar with [data-ai-host] (Home's and In Transit's did until UI-285): the launcher ignores it.
  if (opts.host) { const bar = new d.Node('div'); bar.setAttribute('data-ai-host', ''); d.body.appendChild(bar); d.bar = bar; }
  if (opts.tile) { const tl = new d.Node('button'); tl.setAttribute('data-ai-open', ''); d.body.appendChild(tl); d.tile = tl; }
  if (opts.helpDoc) { d.body.setAttribute('data-help-src', opts.helpDoc[0]); d.body.setAttribute('data-help-title', opts.helpDoc[1]); }
  if (opts.floatingHelp) { const h = new d.Node('button'); h.className = 'topbar-help'; h.style.position = 'fixed'; h.style.bottom = '22px'; d.body.appendChild(h); d.help = h; }
  const sent = [], strips = [], timers = [];
  const sb = {
    document: d.document, location: { pathname: '/RRV8/' + (opts.file || 'admin-users.html') },
    console: { log() {}, warn() {}, error() {} },
    setTimeout: (f) => { timers.push(f); return timers.length; },
    CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
    RRDB: { active: () => ({ n: 'RapidReconciler_Prod_V8' }) },
    RRAI: { FEATURES: ['summaries', 'explain', 'ask', 'drafting', 'admin'], get: () => 'full', masks: () => false,
            showSent: (elx, p) => sent.push(p) },
  };
  Object.assign(sb, d.window);
  sb.window = sb;
  sb.RRV8 = { aiDocs: { renderStrip: (host, slugs, id) => strips.push({ slugs, id }) } };
  vm.createContext(sb);
  vm.runInContext(opts.context || CONTEXT, sb, { filename: 'ai-context.js' });
  if (opts.producer) sb.RRV8.aiContext.register(opts.producer);
  vm.runInContext(opts.launcher || LAUNCHER, sb, { filename: 'ai-launcher.js' });
  timers.splice(0).forEach((f) => f());   // the deferred mount
  const L = sb.RRV8.aiLauncher;
  const btn = d.document.querySelector('.rr-ai-launch'), drawer = d.document.querySelector('.ai-drawer');
  return { d, sb, L, btn, drawer, sent, strips };
}

let failures = 0; const reds = [];
function check(id, name, cond, detail) {
  if (!cond) { failures++; reds.push(id); }
  console.log('  ' + (cond ? 'ok  ' : 'FAIL') + '  ' + id + ' ' + name + (cond || !detail ? '' : '\n          ' + detail));
}
const tick = () => new Promise((r) => setImmediate(r));

async function run(srcs) {
  // L1
  { const a = boot({ host: true, launcher: srcs.launcher });
    const b = boot({ launcher: srcs.launcher });
    const c = boot({ floatingHelp: true, launcher: srcs.launcher });
    // UI-285 (owner 2026-12-20: "right justified and in the same place on all the screens"): the corner on every page,
    // a [data-ai-host] bar or not; a help "?" floating in that corner steps up above it.
    const corner = (x) => x.btn && x.btn.parentNode === x.d.body && x.btn.classList.contains('is-float') && x.d.body.classList.contains('has-ai-float');
    check('L1', 'floating in the bottom-right corner on every page, a bar or not; a floating help "?" moves above it',
      corner(a) && corner(b) && corner(c) && a.btn.parentNode !== a.d.bar
      && c.d.help.style.bottom === '80px' && c.d.help.classList.contains('is-above-ai'),
      JSON.stringify({ a: a.btn && a.btn.className, b: b.btn && b.btn.className, c: c.btn && c.btn.className, help: c.d.help.style.bottom })); }

  const producer = {
    page: 'home', context: () => ({ company: '90001', period: 'Nov 2026' }),
    suggest: () => [{ text: 'Why is company 90001 $31.4K out?' }],
    ask: (q) => q === 'refuse' ? Promise.resolve({ ok: false, why: 'AI is off for this database.' })
      : new Promise((r) => setTimeout(() => r({ ok: true, text: 'Because ' + q, slugs: ['inventory-reconcile'], prompt: 'PROMPT' }), 5)),
  };
  // L2
  { const t = boot({ host: true, file: 'home.html', producer, launcher: srcs.launcher });
    t.d.document.title = 'Home — RapidReconciler';
    t.btn.dispatch('click');
    const chips = t.drawer.querySelectorAll('.ai-drawer-chip').map((c) => c.textContent);
    check('L2', 'opening announces "ai", reflows the page and shows the page, scope and suggestions',
      t.L.isOpen() && t.d.html.classList.contains('ai-open') && t.btn.getAttribute('aria-expanded') === 'true'
      && t.d.events.some((e) => e.type === 'rrv8:sidepanel' && e.detail.panel === 'ai')
      && t.drawer.querySelector('.ai-drawer-ctx').textContent === 'Home · Company 90001 · Nov 2026'
      && JSON.stringify(chips) === JSON.stringify(['Why is company 90001 $31.4K out?', 'What should I work on first?']),
      JSON.stringify({ ctx: t.drawer.querySelector('.ai-drawer-ctx').textContent, chips })); }
  // L3
  { const t = boot({ host: true, producer, launcher: srcs.launcher });
    t.L.open();
    t.sb.dispatchEvent(new t.sb.CustomEvent('rrv8:sidepanel', { detail: { panel: 'help' } }));
    const closedByHelp = !t.L.isOpen() && !t.d.html.classList.contains('ai-open') && t.btn.getAttribute('aria-expanded') === 'false';
    t.L.open(); t.d.fireDoc('keydown', { key: 'Escape' });
    const closedByEsc = !t.L.isOpen();
    t.btn.dispatch('click'); const reopened = t.L.isOpen(); t.btn.dispatch('click');
    check('L3', 'help opening, Escape and the launcher each close it',
      closedByHelp && closedByEsc && reopened && !t.L.isOpen(), JSON.stringify({ closedByHelp, closedByEsc, reopened })); }
  // L4
  { const t = boot({ host: true, producer, launcher: srcs.launcher });
    const p = t.L.ask('why?');
    const second = await t.L.ask('again?');
    const turn = t.drawer.querySelectorAll('.ai-drawer-turn');
    const thinking = turn[0] && turn[0].querySelector('.ai-drawer-a').textContent;
    await p;
    const a = turn[0].querySelector('.ai-drawer-a');
    await t.L.ask('refuse');
    const turns = t.drawer.querySelectorAll('.ai-drawer-turn');
    const why = turns[1] && turns[1].querySelector('.ai-drawer-a');
    check('L4', 'echo, Thinking…, answer with links and What was sent; a refusal shows its reason; no second send while busy',
      second === null && turns.length === 2 && turn[0].querySelector('.ai-drawer-q').textContent === 'why?' && thinking === 'Thinking…'
      && a.textContent === 'Because why?' && !a.classList.contains('is-thinking') && JSON.stringify(t.sent) === JSON.stringify(['PROMPT'])
      && t.strips.length === 1 && t.strips[0].slugs[0] === 'inventory-reconcile'
      && why && why.textContent === 'AI is off for this database.' && why.classList.contains('is-why') && t.L.isOpen(),
      JSON.stringify({ second, n: turns.length, thinking, a: a.textContent, sent: t.sent, strips: t.strips, why: why && why.textContent })); }

  // L5
  { const t = boot({ host: true, producer, tile: true, launcher: srcs.launcher });
    const input = t.drawer.querySelector('textarea'), form = t.drawer.querySelector('form');
    input.value = 'typed?';
    form.dispatch('submit');
    const turns = t.drawer.querySelectorAll('.ai-drawer-turn');
    const cleared = input.value === '' && turns.length === 1 && turns[0].querySelector('.ai-drawer-q').textContent === 'typed?';
    t.L.close();
    const tile = t.d.tile;
    t.d.fireDoc('click', { preventDefault() {}, target: { closest: (sel) => (sel === '[data-ai-open]' ? tile : null) } });
    check('L5', 'a typed question empties the box once asked; a [data-ai-open] tile carries the icon and opens the panel',
      cleared && tile.innerHTML === t.L.ICON && t.L.isOpen(),
      JSON.stringify({ value: input.value, turns: turns.length, icon: tile.innerHTML === t.L.ICON, open: t.L.isOpen() })); }

  // L6
  { let asked = 0;
    const counting = Object.assign({}, producer, { ask: (q) => { asked++; return producer.ask(q); } });
    const DOC = '../RRUniversity/administrator-start-here.html#data';
    const t = boot({ file: 'admin-data-refresh.html', producer: counting, helpDoc: [DOC, 'Data refresh'], launcher: srcs.launcher, context: srcs.context });
    t.btn.dispatch('click');
    const chip = t.drawer.querySelectorAll('.ai-drawer-chip').find((c) => c.textContent === 'What does this page do?');
    if (chip) chip.dispatch('click');
    await tick();
    const a = t.drawer.querySelector('.ai-drawer-a');
    const frame = a && a.querySelector('iframe'), link = a && a.querySelector('a');
    const helpAsked = asked;
    // The control: the same question on a page with no help doc goes to the page's AI.
    const u = boot({ file: 'admin-data-refresh.html', producer: counting, launcher: srcs.launcher, context: srcs.context });
    await u.L.ask('What does this page do?');
    check('L6', '"What does this page do?" shows the page\'s help doc in the panel with no AI call; with no doc it asks AI',
      !!chip && helpAsked === 0 && t.sent.length === 0 && a.classList.contains('is-help')
      && frame && frame.getAttribute('src') === '../RRUniversity/administrator-start-here.html?embed=1#data'
      && link && link.getAttribute('href') === DOC && link.getAttribute('target') === '_blank' && asked === 1,
      JSON.stringify({ chip: !!chip, helpAsked, sent: t.sent, cls: a && a.className, src: frame && frame.getAttribute('src'), asked })); }

  // H1: help-sidebar's half, sliced out and run with its page stubbed.
  { const help = srcs.help;
    const pick = (start, end) => { const i = help.indexOf(start); const j = help.indexOf(end, i); if (i < 0 || j < 0) { console.log('HARNESS BROKEN: help-sidebar.js anchor ' + start); process.exit(1); } return help.slice(i, j + end.length); };
    const announce = pick('    function announce() {', "if (e.detail && e.detail.panel !== 'help' && isOpen()) close(); });");
    const openGloss = pick('    function openGlossary() {', '\n    }');
    const openSrc = pick('    function openSrc(src, title, band) {', '\n    }');
    const events = [], wl = {};
    let open = true, closed = 0;
    const cl = () => ({ add() {}, remove() {}, contains: () => false });
    const sb = {
      window: null, CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
      isOpen: () => open, close: () => { closed++; },
      titleEl: {}, frame: { getAttribute: () => null, setAttribute() {} }, glossEl: {}, show() {}, embedSrc: (s) => s,
      drawer: { classList: cl() }, helpBtn: null, paintBandPills() {}, activeBand: null, glossaryHtml: () => '',
      document: { documentElement: { classList: cl() }, body: { getAttribute: () => '' } },
    };
    sb.window = { addEventListener: (t, f) => { (wl[t] = wl[t] || []).push(f); }, dispatchEvent: (e) => { events.push(e); (wl[e.type] || []).forEach((f) => f(e)); } };
    vm.createContext(sb);
    vm.runInContext(announce + '\n' + openGloss + '\n' + openSrc, sb, { filename: 'help-sidebar.js' });
    sb.openSrc('doc.html', 'T');
    sb.openGlossary();
    const helpEvents = events.filter((e) => e.detail && e.detail.panel === 'help').length;
    const closedBefore = closed;
    sb.window.dispatchEvent(new sb.CustomEvent('rrv8:sidepanel', { detail: { panel: 'ai' } }));
    check('H1', 'help announces on openSrc and openGlossary, and closes when the AI panel opens',
      helpEvents === 2 && closedBefore === 0 && closed === 1, JSON.stringify({ helpEvents, closedBefore, closed })); }
}

function pages() {
  const dir = path.join(ROOT, 'RRV8');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.html'));
  const missing = files.filter((f) => { const s = read('RRV8/' + f); return !/<script defer src="ai-launcher\.js"><\/script>/.test(s) || !/<script src="ai-context\.js"><\/script>/.test(s) || !/<link href="ai-launcher\.css" rel="stylesheet">/.test(s); });
  const strip = (f) => read('RRV8/' + f).replace(/<!--[\s\S]*?-->/g, '');
  // UI-285: no page names a host any more, so the launcher sits in the same corner everywhere.
  const hosts = files.filter((f) => /data-ai-host/.test(strip(f)));
  const uni = ['home.html', 'transit.html'].filter((f) => /id="haUni"|id="haHelp"|RRFrame\.wireUniSearch/.test(strip(f)));
  check('P1', 'every V8 page loads the launcher and the registry; none hosts it in a bar; no University pill',
    files.length >= 21 && !missing.length && !hosts.length && !uni.length && !/wireUniSearch/.test(read('RRV8/home-frame.js')),
    JSON.stringify({ files: files.length, missing, hosts, uni }));
}

function mutate(src, from, to, what) {
  if (src.split(from).length !== 2) { console.log('HARNESS BROKEN: mutation anchor for "' + what + '"'); process.exit(1); }
  return src.split(from).join(to);
}

(async () => {
  const base = { launcher: LAUNCHER, help: HELP, context: CONTEXT };
  console.log('ai-launcher.js, its panel, and the help drawer\'s side');
  await run(base);
  pages();
  const shipped = failures;
  const arms = [
    ['the help "?" stays in the launcher\'s corner', 'L1', Object.assign({}, base, { launcher: mutate(LAUNCHER, "      helpFloat.style.bottom = '80px';\n", '', 'help step-up') })],
    ['the launcher joins a [data-ai-host] bar again', 'L1', Object.assign({}, base, { launcher: mutate(LAUNCHER, "  function place() {\n", "  function place() {\n    var host = document.querySelector('[data-ai-host]');\n    if (host) { host.appendChild(btn); return; }\n", 'host') })],
    ['the launcher drops its side-panel listener', 'L3', Object.assign({}, base, { launcher: mutate(LAUNCHER, "window.addEventListener('rrv8:sidepanel', function (e) { if (e.detail && e.detail.panel !== 'ai') close(); });", '', 'listener') })],
    ['help\'s openSrc stops announcing', 'H1', Object.assign({}, base, { help: mutate(HELP, "    function openSrc(src, title, band) {\n      announce();", '    function openSrc(src, title, band) {', 'help announce') })],
  ];
  arms.push(['ai-context.js sends the help question to AI again', 'L6', Object.assign({}, base, { context: mutate(CONTEXT, "    if (help) return Promise.resolve({ ok: true, text: '', slugs: [], prompt: '', help: help });\n", '', 'help answer') })]);
  arms.push(['the panel keeps a typed question in the box', 'L5', Object.assign({}, base, { launcher: mutate(LAUNCHER, "      input.value = '';\n", '', 'clear') })]);
  let armFail = 0;
  for (const [name, want, srcs] of arms) {
    failures = 0; reds.length = 0;
    const saved = console.log; console.log = () => {};
    try { await run(srcs); } finally { console.log = saved; }
    const hit = reds.includes(want);
    if (!hit) armFail++;
    console.log('  ' + (hit ? 'ok  ' : 'FAIL') + '  arm: ' + name + ' turns ' + want + ' red' + (hit ? '' : ' (reds: ' + reds.join(',') + ')'));
  }
  if (shipped || armFail) { console.log('\nFAIL: ' + shipped + ' assertion(s), ' + armFail + ' mutation control(s)'); process.exit(1); }
  console.log('\nPASS: every assertion and every mutation control');
})();
