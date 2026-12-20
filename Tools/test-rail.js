/* test-rail.js -- UI-273: the step rail on every V8 Home tab, and the Help on every band.
 *
 *   node Tools/test-rail.js
 *
 * Owner, 2026-12-09, after round 1 (a Walk me through this rail): "I think the rail can replace the Here's your
 * day section. Step 1 should list what needs to be reviewed, along with any AI insights. Those items should be
 * highlighted. This is the on line training built in to the product. Each band also needs a help icon explaining
 * what they are looking at and what to do to resolve. Each tab should have it's own rail." Rulings the same
 * evening: on every tab and collapsible (remembered per user); a step per band, from the data; both roles.
 *
 * jsdom is not a dependency of this repo, so this parses markup with a small HTML parser (the one
 * test-ui269-admin-bands.js uses, plus :not() and comma lists) and runs the SHIPPED rail engine, band builders
 * and help-sidebar.js, sliced from the files, over it.
 *
 *   B1  the bands on a tab become steps in screen order, each in its own state; one inside a hidden part, an
 *       unknown kind and a repeated key are not steps
 *   B2  the Data Health builders mark their rows: attention attn, could-not-run open, explained clear, cleared
 *       clear; the model/roll bands take their state from the marker they drew
 *   B3  the real Tools, On Hand, Audit Center and Reports markup in home.html: each band a step, each with Help
 *   S1  step 1 lists only the attn bands under Needs your attention, the open ones apart, and says all clear
 *       when there are none
 *   R1  the rail: a chip per step in its state, the step at hand ringed, Next / Previous / a chip move it,
 *       step 1 marks the attn bands amber, a band step outlines its band blue
 *   R2  each tab keeps its own step (and the other view's tabs are untouched); a hidden tab draws no rail, nor
 *       the analyst's tabs without analyst rights
 *   R3  Hide steps folds to one line (chips kept, card gone, nothing lit) and is remembered per user
 *   R4  the analyst's AI read is moved into step 1, and moved home (not destroyed) on any other step
 *   R5  a band's card says what it is, what to do, its line and its read, and carries its Help and Read more
 *   A1  the accountant's company cards: marked complete clear, out of balance attn, the analyst's open
 *   H1  every band kind has a Help section in the guide, and the guide is current with BAND_GUIDE
 *   H2  every kind's Read more is on the ai-docs.js list and is a real file
 *   H3  every band kind the page names (data-band, #hb-) is a BAND_GUIDE kind; every tab has a
 *       panel in the markup and an intro
 *   P1  help-sidebar.js: the rail card's Help pill painted AFTER the panel loaded opens its band's section; again
 *       closes it; the click never reaches the element it sits in (the bands carry no Help since UI-285)
 *
 * FOUR MUTATION CONTROLS: step 1 counting open bands as needing attention (must redden S1 only), the
 * hidden-part skip dropped (B1 only), help-sidebar wiring band buttons once at load (P1 only), and a Help
 * section dropped from the guide (H1 only).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const HOME = read('RRV8/home.html');
const SIDEBAR = read('Tools/help-sidebar.js');
const AI_DOCS = read('RRV8/ai-docs.js');
const GUIDE = read('RRUniversity/start-here-inventory.html');
const builder = require('./build-home-band-help.js');

let failures = 0, reds = [];
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failures++; reds.push(name.split(' ')[0]); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name + (ok ? '' : '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)));
}
function slice(hay, start, end, what) {
  const i = hay.indexOf(start);
  if (i < 0 || hay.indexOf(start, i + 1) >= 0) { console.log('HARNESS BROKEN: ' + what + ' start anchor not found exactly once'); process.exit(1); }
  const j = hay.indexOf(end, i + start.length);
  if (j < 0) { console.log('HARNESS BROKEN: ' + what + ' end anchor not found'); process.exit(1); }
  return hay.slice(i, j);
}
function mutate(src, from, to, what) {
  if (src.indexOf(from) < 0 || src.indexOf(from) !== src.lastIndexOf(from)) { console.log('HARNESS BROKEN: mutation "' + what + '" anchor not found exactly once'); process.exit(1); }
  return src.replace(from, to);
}

// ---------------------------------------------------------------- a small DOM
const VOID = new Set(['input', 'br', 'img', 'meta', 'link', 'hr', 'circle', 'path', 'line', 'rect', 'polyline']);
function decode(s) {
  return s.replace(/&mdash;/g, '—').replace(/&rsquo;/g, '’').replace(/&hellip;/g, '…').replace(/&middot;/g, '·')
    .replace(/&rarr;/g, '→').replace(/&larr;/g, '←').replace(/&times;/g, '×').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function enc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
class El {
  constructor(tag, attrs, doc) { this.tagName = tag; this.attrs = attrs || {}; this.children = []; this.parentNode = null; this._l = {}; this.doc = doc; this.scrolled = 0; }
  get id() { return this.attrs.id || ''; }
  get hidden() { return 'hidden' in this.attrs; }
  set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = String(v); }
  get classList() {
    const el = this, list = () => (el.attrs.class || '').split(/\s+/).filter(Boolean), put = (l) => { el.attrs.class = l.join(' '); };
    return {
      contains: (c) => list().includes(c),
      add: (c) => { const l = list(); if (!l.includes(c)) l.push(c); put(l); },
      remove: (c) => put(list().filter((x) => x !== c)),
      toggle: (c, on) => { const has = list().includes(c); const want = on === undefined ? !has : !!on; put(list().filter((x) => x !== c).concat(want ? [c] : [])); return want; }
    };
  }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return k in this.attrs; }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  set textContent(v) { this.children = [String(v)]; }
  get innerHTML() { return this.children.map((c) => (typeof c === 'string' ? enc(c) : c.outerHTML)).join(''); }
  set innerHTML(v) { this.children.forEach((c) => { if (typeof c !== 'string') c.parentNode = null; }); this.children = []; parseInto(this, String(v), this.doc); }
  get outerHTML() {
    const a = Object.keys(this.attrs).map((k) => ' ' + k + (this.attrs[k] === '' ? '' : '="' + enc(this.attrs[k]) + '"')).join('');
    return '<' + this.tagName + a + '>' + (VOID.has(this.tagName) ? '' : this.innerHTML + '</' + this.tagName + '>');
  }
  elements() { const out = []; (function walk(e) { e.children.forEach((c) => { if (typeof c !== 'string') { out.push(c); walk(c); } }); })(this); return out; }
  querySelectorAll(sel) { return this.elements().filter((e) => matches(e, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let e = this; e && e instanceof El; e = e.parentNode) if (matches(e, sel)) return e; return null; }
  contains(n) { for (let e = n; e; e = e.parentNode) if (e === this) return true; return false; }
  appendChild(n) { if (n.parentNode) n.parentNode.children = n.parentNode.children.filter((c) => c !== n); n.parentNode = this; this.children.push(n); return n; }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.children = n.parentNode.children.filter((c) => c !== n);
    n.parentNode = this; const i = this.children.indexOf(ref); if (i < 0) this.children.push(n); else this.children.splice(i, 0, n); return n;
  }
  addEventListener(t, f) { (this._l[t] = this._l[t] || []).push(f); }
  scrollIntoView() { this.scrolled++; }
  click() { dispatch(this.doc, this); }
}
function parseInto(root, html, doc) {
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[0].startsWith('<!--')) continue;
    if (m[1]) { const tag = m[1].toLowerCase(); for (let i = stack.length - 1; i > 0; i--) if (stack[i].tagName === tag) { stack.length = i; break; } continue; }
    if (m[2]) {
      const tag = m[2].toLowerCase(), attrs = {};
      const ar = /([^\s=>\/]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      let a; while ((a = ar.exec(m[3] || ''))) attrs[a[1]] = decode(a[3] != null ? a[3] : a[4] != null ? a[4] : a[5] != null ? a[5] : '');
      const el = new El(tag, attrs, doc); el.parentNode = top; top.children.push(el);
      if (!m[4] && !VOID.has(tag)) stack.push(el);
      continue;
    }
    if (m[5] && m[5].trim()) top.children.push(decode(m[5]));
  }
  return root;
}
// Selectors: comma lists of descendant chains over compounds of tag, #id, .class, [attr], [attr="v"], :not(.class).
function compound(e, c) {
  const m = /^([a-z0-9*]+)?((?:#[\w-]+|\.[\w-]+|\[[^\]]+\]|:not\(\.[\w-]+\))*)$/i.exec(c);
  if (!m) throw new Error('selector not supported: ' + c);
  if (m[1] && m[1] !== '*' && e.tagName !== m[1].toLowerCase()) return false;
  return (m[2].match(/#[\w-]+|\.[\w-]+|\[[^\]]+\]|:not\(\.[\w-]+\)/g) || []).every((p) => {
    if (p[0] === '#') return e.id === p.slice(1);
    if (p[0] === '.') return e.classList.contains(p.slice(1));
    if (p[0] === ':') return !e.classList.contains(p.slice(6, -1));
    const am = /^\[([\w-]+)(?:(\^?=)"([^"]*)")?\]$/.exec(p); if (!am) throw new Error('attr selector: ' + p);
    const v = e.getAttribute(am[1]); if (v == null) return false;
    return !am[2] ? true : am[2] === '=' ? v === am[3] : v.startsWith(am[3]);
  });
}
function matches(e, sel) {
  return sel.split(',').some((one) => {
    const parts = one.trim().split(/\s+/);
    if (!compound(e, parts[parts.length - 1])) return false;
    let i = parts.length - 2;
    for (let cur = e.parentNode; i >= 0 && cur && cur instanceof El; cur = cur.parentNode) if (compound(cur, parts[i])) i--;
    return i < 0;
  });
}
function makeDoc() {
  const doc = { _l: { click: [] }, readyState: 'complete' };
  doc.documentElement = new El('html', {}, doc);
  doc.body = new El('body', {}, doc);
  doc.documentElement.appendChild(doc.body);
  doc.createElement = (t) => new El(t, {}, doc);
  doc.getElementById = (id) => doc.documentElement.querySelector('#' + id);
  doc.querySelector = (s) => doc.documentElement.querySelector(s);
  doc.querySelectorAll = (s) => doc.documentElement.querySelectorAll(s);
  doc.addEventListener = (t, f, cap) => { (doc._l[t] = doc._l[t] || []).push({ f, cap: !!cap }); };
  return doc;
}
// A click: the document's capture listeners, then the target and its ancestors, then the document's bubble ones.
function dispatch(doc, target) {
  let stopped = false;
  const ev = { type: 'click', target, stopPropagation() { stopped = true; }, preventDefault() {} };
  (doc._l.click || []).filter((x) => x.cap).forEach((x) => { if (!stopped) x.f(ev); });
  for (let e = target; e && e instanceof El && !stopped; e = e.parentNode) (e._l.click || []).forEach((f) => { if (!stopped) f(ev); });
  (doc._l.click || []).filter((x) => !x.cap).forEach((x) => { if (!stopped) x.f(ev); });
}
// home.html's markup without its scripts and styles (whose < and > the small parser would misread).
const MARKUP = HOME.replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<style\b[\s\S]*?<\/style>/g, '');

// ---------------------------------------------------------------- the shipped code
const ENGINE_SRC = slice(HOME, '  var RAIL_DOC = ', '\n  // UI-231 gave the Administrator', 'rail engine');
const ESC_SRC = slice(HOME, '\n  function esc(s) {\n    return String(s == null', '\n  function initials', 'esc');
const SUBVIEWS_SRC = slice(HOME, '  var SUBVIEWS = {', '\n  var _subDefault', 'SUBVIEWS');
const ROWS_SRC = slice(HOME, '  // UI-273: each row is a band on the tab', '\n  var _ALH_WORDS', 'Data Health row builders');
const MARKER_SRC = slice(HOME, '  function _bandStateFromMarker(el) {', '\n  // ACCOUNT ROLL FORWARD band', '_bandStateFromMarker');

// The engine in a fresh page. `opts.engine` swaps in a mutated engine source.
function page(opts) {
  opts = opts || {};
  const doc = makeDoc();
  parseInto(doc.body, (opts.body || '') + '<div id="walkRail" hidden></div><div id="walkCard" hidden></div>'
    + '<div id="analystDayBriefTop" hidden><div class="alh-brief-ai" id="analystDayBriefAi"><p class="alh-brief-body" id="analystDayBriefBody">AI READ OF THE DAY</p></div></div>', doc);
  const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m }; };
  const win = { RRV8: {}, RR_SESSION: { user: { u: opts.user || 'ana@example.com' } } };
  vm.runInNewContext(AI_DOCS, { window: win });
  const ctx = {
    window: win, RRV8: win.RRV8, document: doc, console, setTimeout, clearTimeout, JSON, Math, String, Object, Array,
    sessionStorage: opts.session || store(), localStorage: opts.local || store(),
    ROLE: opts.role || 'analyst', CUR: opts.tab || 'work', CAN: opts.can !== false, SOLO: opts.solo || '', NAMES: opts.names || {},
    went: []
  };
  vm.createContext(ctx);
  vm.runInContext(ESC_SRC + '\n' + SUBVIEWS_SRC
    + '\nfunction $(id) { return document.getElementById(id); }'
    + '\nfunction _viewRole() { return ROLE; } function _curSubView() { return CUR; } function canAnalyst() { return CAN; }'
    + '\nfunction _setSubView(k) { went.push(k); }'
    + '\nfunction _ccyAmt(c, n) { return "$" + Number(n).toLocaleString("en-US"); } function money(n) { return "$" + n; }'
    + '\nvar _acctData = null, _analystSoloCo = SOLO, _coNames = NAMES;'
    + '\n' + (opts.engine || ENGINE_SRC) + '\n' + ROWS_SRC + '\n' + MARKER_SRC
    + '\nthis.api = { renderWalkRail, _railReadBands, _railSteps, _railHelpHtml, _railChipsSet, _wlBandAttrs, _wlBandLine,'
    + ' _analystInlineRow, _analystClearedHtml, _bandStateFromMarker, BAND_GUIDE, RAIL_TABS, RAIL_INTRO, RAIL_DOC, SUBVIEWS,'
    + ' at: function () { return _railAt; } };', ctx);
  ctx.doc = doc;
  ctx.click = (el) => dispatch(doc, el);
  ctx.rail = () => doc.getElementById('walkRail');
  ctx.card = () => doc.getElementById('walkCard');
  ctx.chips = () => ctx.rail().querySelectorAll('.walk-rail-chip').map((c) => c.className.replace('walk-rail-chip', '').trim());
  ctx.title = () => { const t = ctx.rail().querySelector('.walk-rail-title'); return t ? t.textContent : ''; };
  ctx.lit = (cls) => doc.documentElement.querySelectorAll('.' + cls).map((e) => e.getAttribute('data-band-key') || e.getAttribute('data-band'));
  ctx.setTab = (t) => { ctx.CUR = t; };
  return ctx;
}
const band = (kind, state, extra) => '<div data-band="' + kind + '"' + (state ? ' data-band-state="' + state + '"' : '') + (extra || '') + '>'
  + '<span data-band-line hidden>' + kind + ' line</span></div>';

// ---------------------------------------------------------------- B: bands become steps
function runB1(engine) {
  const p = page({ engine, body: '<section id="analystWorklist">'
    + band('model', 'clear') + band('uom', 'attn')
    + '<div hidden>' + band('frozen', 'attn') + '</div>'
    + band('nosuchkind', 'attn') + band('uom', 'clear', ' data-band-key="uom"') + band('glclass', 'open')
    + '</section>' });
  const steps = p.api._railSteps(p.api._railReadBands(p.doc.getElementById('analystWorklist')));
  check('B1 bands become steps in screen order, in their own states; hidden, unknown and repeated are not steps',
    steps.map((s) => s.key + ':' + s.state), ['review:attn', 'model:clear', 'uom:attn', 'glclass:open']);
}
console.log('shipped');
runB1();
{
  const p = page();
  const A = p.api;
  const host = p.doc.createElement('div');
  host.innerHTML = A._analystInlineRow({ id: 'uom', title: 'UOM Conversion', state: 'attention', detailHtml: '3 items' })
    + A._analystInlineRow({ id: 'frozen', title: 'Frozen Cost', state: 'open', detailHtml: 'could not run' })
    + A._analystInlineRow({ id: 'glclass', title: 'GL Class Integrity', state: 'attention' }, 'clear')
    + [{ id: 'multicost', title: 'Multiple Costs', state: 'attention' }].map(A._analystInlineRow).join('')
    + A._analystClearedHtml([{ title: 'UOM', clearedSummary: 'uom' }]);
  const roll = p.doc.createElement('div');
  roll.innerHTML = '<div class="alh-model-row"><span class="alh-item-open">•</span></div>';
  A._bandStateFromMarker(roll);
  const model = p.doc.createElement('div');
  model.innerHTML = '<div class="alh-model-row"><span class="alh-item-warn">▲</span></div>';
  A._bandStateFromMarker(model);
  const bands = A._railReadBands(host);
  check('B2 Data Health rows: attention attn, could-not-run open, explained clear, (map index ignored) attn, cleared clear; markers give open / attn',
    [bands.map((b) => b.key + ':' + b.state), bands[0].line, roll.getAttribute('data-band-state'), model.getAttribute('data-band-state'),
      host.querySelectorAll('.band-help').length],
    // UI-285: the rows carry no Help button (the AI panel's suggestions replace them).
    [['uom:attn', 'frozen:open', 'glclass:clear', 'multicost:attn', 'cleared:clear'], '3 items', 'open', 'attn', 0]);
}
{
  const p = page();
  const real = p.doc.createElement('div');
  parseInto(real, MARKUP, p.doc);
  const kinds = (id) => p.api._railReadBands(real.querySelector('#' + id)).map((b) => b.kind);
  const helps = (id) => real.querySelector('#' + id).querySelectorAll('.band-help[data-help-src]').map((h) => h.getAttribute('data-help-src').split('#')[1]);
  const tools = real.querySelector('#analystTools');
  tools.hidden = false;
  const audit = real.querySelector('#acctAudit'); audit.hidden = false;
  const perp = real.querySelector('#acctPerpetual'); perp.hidden = false;
  const rpt = real.querySelector('#analystReports'); rpt.hidden = false;
  // UI-285 (owner 2026-12-20, "Remove them too"): the bands carry no Help button; the rail card has one per step.
  check('B3 the real markup: Tools, On Hand, Audit Center and Reports bands are steps, none with a Help button',
    [kinds('analystTools'), helps('analystTools'), kinds('acctPerpetual'), helps('acctPerpetual').sort(), kinds('acctAudit'), helps('acctAudit'), kinds('analystReports'), helps('analystReports')],
    [['tool-service', 'tool-fiscal', 'tool-reload-cardex'], [],
      ['perp-contrib', 'perp-resid', 'perp-grid'], [], ['audit'], [], ['rpt-batch'], []]);
}

// ---------------------------------------------------------------- S / R: the rail
function runS1(engine) {
  const p = page({ engine, body: '<section id="analystWorklist">' + band('model', 'info') + band('uom', 'attn') + band('frozen', 'open') + '</section>' });
  p.api.renderWalkRail('work', null);
  const need = (cls) => p.card().querySelectorAll('ul.walk-card-need' + cls + ' .walk-card-needgo').map((b) => b.getAttribute('data-rail-go'));
  const q = page({ engine, body: '<section id="analystWorklist">' + band('model', 'clear') + band('frozen', 'open') + '</section>' });
  q.api.renderWalkRail('work', null);
  check('S1 step 1: Needs your attention holds only attn, open ones apart; none attn says all clear',
    [need(':not(.is-wait)'), need('.is-wait'), /Could not be checked/.test(p.card().textContent),
      !!q.card().querySelector('.walk-card-allclear'), q.card().querySelectorAll('ul.walk-card-need:not(.is-wait) li').length, q.chips()[0]],
    [['uom'], ['frozen'], true, true, 0, 'is-current is-clear']);
}
runS1();
{
  const body = '<section id="analystWorklist">' + band('model', 'info') + band('uom', 'attn') + band('cleared', 'clear') + '</section>'
    + '<section id="analystTxVar" hidden>' + band('txv-overview', 'info') + band('txv-card', 'attn', ' data-band-key="txv:A"') + band('txv-card', 'attn', ' data-band-key="txv:B"') + '</section>';
  const p = page({ body });
  p.api.renderWalkRail('work', null);
  const r1 = [p.chips(), p.title(), p.lit('rail-mark'), p.lit('walk-focus')];
  p.click(p.rail().querySelector('[data-rail-next]'));
  const r2 = [p.title(), p.lit('rail-mark'), p.lit('walk-focus'), p.chips()[1]];
  p.click(p.rail().querySelectorAll('.walk-rail-chip')[2]);
  const r3 = [p.title(), p.lit('walk-focus')];
  p.click(p.rail().querySelector('[data-rail-prev]'));
  check('R1 a chip per step in its state, ringed where you are; step 1 marks attn bands amber; Next / a chip / Previous move and outline blue',
    [r1, r2, r3, p.title()],
    [[['is-current is-attn', 'is-info', 'is-attn', 'is-clear'], 'Step 1 of 4: What to review', ['uom'], []],
      ['Step 2 of 4: Model DMAAI Table', [], ['model'], 'is-current is-info'],
      ['Step 3 of 4: UOM Conversion', ['uom']], 'Step 2 of 4: Model DMAAI Table']);

  // R2: tabs keep their own place; a hidden tab has no rail; analyst tabs without rights have none.
  p.doc.getElementById('analystTxVar').hidden = false;
  p.setTab('txvar'); p.api.renderWalkRail('txvar', null);
  const tx1 = p.title();
  p.click(p.rail().querySelectorAll('.walk-rail-chip')[3]);
  const tx2 = p.title();
  p.setTab('work'); p.api.renderWalkRail('work', null);
  const back = p.title();
  p.doc.getElementById('analystWorklist').hidden = true;
  p.api.renderWalkRail('work', null);
  const hiddenTab = [p.rail().hidden, p.card().hidden, p.lit('walk-focus')];
  const noRights = page({ body, can: false });
  noRights.api.renderWalkRail('work', null);
  check('R2 each tab keeps its own step; a hidden tab and the analyst\'s tabs without rights draw no rail',
    [tx1, tx2, back, Object.keys(p.api.at()).sort(), hiddenTab, noRights.rail().hidden],
    ['Step 1 of 4: What to review', 'Step 4 of 4: Pattern card', 'Step 2 of 4: Model DMAAI Table', ['analyst|txvar', 'analyst|work'], [true, true, []], true]);
}
{
  const local = (() => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m }; })();
  const body = '<section id="analystWorklist">' + band('model', 'info') + band('uom', 'attn') + '</section>';
  const p = page({ body, local, user: 'Ana@Example.com' });
  p.api.renderWalkRail('work', null);
  p.click(p.rail().querySelector('[data-rail-fold]'));
  const folded = [p.rail().classList.contains('is-folded'), p.chips().length, p.card().hidden, p.lit('rail-mark'), p.rail().querySelector('[data-rail-fold]').textContent,
    !!p.rail().querySelector('[data-rail-next]')];
  const again = page({ body, local, user: 'ana@example.com' }); again.api.renderWalkRail('work', null);
  const other = page({ body, local, user: 'bob@example.com' }); other.api.renderWalkRail('work', null);
  check('R3 Hide steps: one line (chips kept, card gone, nothing lit), remembered for this user only',
    [folded, again.rail().classList.contains('is-folded'), other.rail().classList.contains('is-folded'), [...local._m.keys()]],
    [[true, 3, true, [], 'Show steps', false], true, false, ['rrv8.railFolded.ana@example.com']]);
}
{
  const p = page({ body: '<section id="analystWorklist">' + band('model', 'info') + band('uom', 'attn') + '</section>' });
  p.api.renderWalkRail('work', null);
  const inCard = !!p.card().querySelector('[data-rail-aislot] #analystDayBriefAi');
  p.click(p.rail().querySelector('[data-rail-next]'));
  const home = p.doc.getElementById('analystDayBriefAi');
  const acct = page({ role: 'accountant', tab: 'rec', body: '<section id="acctPanels">' + band('acct-co', 'attn', ' data-band-key="co:1"') + '</section>' });
  acct.api.renderWalkRail('rec', null);
  check('R4 the AI read moves into step 1, and home (not destroyed) on another step; no AI slot in the accountant view',
    [inCard, !!home, home && home.parentNode && home.parentNode.id, !!p.card().querySelector('#analystDayBriefAi'), !!acct.card().querySelector('[data-rail-aislot]')],
    [true, true, 'analystDayBriefTop', false, false]);
}
{
  const p = page({ body: '<section id="analystTxVar"><div data-band="txv-card" data-band-key="txv:A" data-band-state="attn" data-band-title="Late receipts">'
    + '<span data-band-line hidden>$100 · 3 rows</span><div class="txv-dx-cause" data-band-read>Receipts posted after the period closed.</div>'
    + '<a class="txv-aibtn is-plain" href="ai.html?x=1" data-band-open title="Open the analysis">View</a></div></section>', tab: 'txvar' });
  p.api.renderWalkRail('txvar', null);
  const need = p.card().querySelector('.walk-card-need li');
  p.click(p.rail().querySelector('[data-rail-next]'));
  const c = p.card();
  const help = c.querySelector('.walk-card-foot .band-help');
  check('R5 a band\'s card: what it is, what to do, its line, its read (never labelled AI), its page (UI-284), Help and Read more',
    [need.textContent.indexOf('$100 · 3 rows') >= 0 && need.textContent.indexOf('Receipts posted') >= 0,
      !!c.querySelector('.walk-card-look'), c.querySelectorAll('.walk-card-todo li').length > 0,
      (c.querySelector('.walk-card-now') || { textContent: '' }).textContent.indexOf('$100 · 3 rows') >= 0,
      (c.querySelector('.walk-card-read') || { textContent: '' }).textContent, /RapidReconciler AI/.test(c.textContent),
      (c.querySelector('.walk-card-open a') || { getAttribute: () => null }).getAttribute('href'), (c.querySelector('.walk-card-open a') || { textContent: '' }).textContent,
      help && help.getAttribute('data-help-src'), help && help.textContent, !!c.querySelector('.walk-doc')],
    [true, true, true, true, 'What RapidReconciler seesReceipts posted after the period closed.', false, 'ai.html?x=1', 'Open the analysis →',
      '../RRUniversity/start-here-inventory.html#hb-txv-card', 'Help', true]);
}
{
  const p = page({ role: 'accountant', tab: 'rec', names: { 100: 'Acme Foods' } });
  const A = p.api, h = p.doc.createElement('div');
  const card = (c, st) => '<div class="wl-card"' + A._wlBandAttrs(c, st) + '>' + A._wlBandLine(c, st) + '</div>';
  h.innerHTML = card({ co: '100', glBal: 5, invBal: 3, oob: 2 }, 'clear') + card({ co: '200', oob: 9 }, 'attn') + card({ co: '300', breaks: 1 }, 'open');
  const b = A._railReadBands(h);
  check('A1 company cards: marked complete clear, out of balance attn, the analyst\'s open; titled by name',
    [b.map((x) => x.key + ':' + x.state + ':' + x.title), b[2].line],
    [['co:100:clear:Acme Foods (Co 100)', 'co:200:attn:Co 200', 'co:300:open:Co 300'], 'Roll-forward break: waiting on the analyst to re-roll.']);
}

// ---------------------------------------------------------------- H: Help
function runH1(guide) {
  const G = page().api.BAND_GUIDE;
  const ids = new Set([...guide.matchAll(/id="(hb-[\w-]+)"/g)].map((m) => m[1]));
  const i = guide.indexOf(builder.START), j = guide.indexOf(builder.END);
  const current = i >= 0 && j > i && guide.slice(i, j + builder.END.length) === builder.render();
  check('H1 every band kind has a Help section in the guide, and the guide is current with BAND_GUIDE',
    [Object.keys(G).filter((k) => !ids.has('hb-' + k)), current], [[], true]);
}
runH1(GUIDE);
{
  const A = page().api, win = { RRV8: {} };
  vm.runInNewContext(AI_DOCS, { window: win });
  const D = win.RRV8.aiDocs.DOCS;
  const bad = Object.keys(A.BAND_GUIDE).filter((k) => { const d = D[A.BAND_GUIDE[k].doc]; return !d || !fs.existsSync(path.join(ROOT, 'RRV8', d.href)); });
  check('H2 every band\'s Read more is on the ai-docs.js list and is a real file', bad, []);
}
{
  const A = page().api;
  const named = new Set([...HOME.matchAll(/data-band="([\w-]+)"/g), ...HOME.matchAll(/#hb-([\w-]+)"/g)].map((m) => m[1]));
  const tabs = [];
  Object.keys(A.RAIL_TABS).forEach((role) => Object.keys(A.RAIL_TABS[role]).forEach((sv) => tabs.push([role, sv, A.RAIL_TABS[role][sv]])));
  const svs = (role) => A.SUBVIEWS[role].map((t) => t.k);
  check('H3 every band kind the page names is a BAND_GUIDE kind; every tab has a panel in the markup and an intro',
    [[...named].filter((k) => !A.BAND_GUIDE[k]), tabs.filter((t) => MARKUP.indexOf('id="' + t[2] + '"') < 0 || !A.RAIL_INTRO[t[1]]).map((t) => t.join(':')),
      svs('analyst').filter((k) => !A.RAIL_TABS.analyst[k]), svs('accountant').filter((k) => !A.RAIL_TABS.accountant[k])],
    [[], [], [], []]);
}

// ---------------------------------------------------------------- P: the shared help panel
function runP1(sidebarSrc) {
  const doc = makeDoc();
  // Home's own shape: a glossary page (body data-help-glossary="home") with the ? host in its controls bar and
  // no band Help in the markup when the panel loads.
  doc.body.setAttribute('data-help-glossary', 'home');
  parseInto(doc.body, '<div id="homeActions" data-help-host></div><div class="wl-top" id="head"></div>', doc);
  let headClicks = 0;
  doc.getElementById('head').addEventListener('click', () => { headClicks++; });
  vm.runInNewContext(sidebarSrc, { window: { RRV8: { GLOSSARY: '- MODEL DMAAI TABLE [ON=home]: the routing.' }, addEventListener() {}, dispatchEvent() {} }, CustomEvent: function () {}, document: doc, console });
  // Painted after the panel loaded, the way every Home band is.
  doc.getElementById('head').innerHTML = page().api._railHelpHtml('acct-co', 'Acme (Co 100)');
  const btn = doc.querySelector('.band-help');
  dispatch(doc, btn.querySelector('svg') || btn);
  const frame = doc.querySelector('.help-drawer-frame'), drawer = doc.querySelector('.help-drawer');
  const opened = [frame.getAttribute('src'), drawer.classList.contains('is-open'), btn.getAttribute('aria-expanded'), doc.querySelector('.help-drawer-title').textContent];
  dispatch(doc, btn);
  check('P1 help panel: a ? painted after load opens its section, again closes it, and the band head never sees the click',
    [opened, drawer.classList.contains('is-open'), headClicks],
    [['../RRUniversity/start-here-inventory.html?embed=1#hb-acct-co', true, 'true', 'Acme (Co 100)'], false, 0]);
}
runP1(SIDEBAR);

const shipped = failures;

// ---------------------------------------------------------------- mutation controls
let armFail = 0;
function arm(label, want, fn) {
  failures = 0; reds = [];
  console.log('\nmutation arm: ' + label);
  fn();
  const ok = reds.length === 1 && reds[0] === want;
  if (!ok) armFail++;
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  arm reddened ' + (reds.join(',') || 'nothing') + '; needed ' + want + ' only');
}
arm('step 1 counts open bands as needing attention', 'S1', () => runS1(mutate(ENGINE_SRC,
  "var need = bands.filter(function (b) { return b.state === 'attn'; });",
  "var need = bands.filter(function (b) { return b.state === 'attn' || b.state === 'open'; });", 'need')));
arm('a band inside a hidden part is still a step', 'B1', () => runB1(mutate(ENGINE_SRC,
  'if (hid && hid !== host && host.contains(hid)) continue;', '', 'hidden skip')));
arm('help-sidebar wires band buttons once, at load', 'P1', () => runP1(mutate(SIDEBAR,
  "    document.addEventListener('click', function (e) {\n      var p = e.target && e.target.closest ? e.target.closest('.band-help[data-help-src]') : null;\n      if (!p) return;",
  "    for (var bi = 0; bi < bandPills.length; bi++) bandPills[bi].addEventListener('click', function (e) { e.stopPropagation(); openSrc(this.getAttribute('data-help-src'), this.getAttribute('data-help-title'), this); });\n    document.addEventListener('click', function (e) {\n      var p = null;\n      if (!p) return;", 'delegation')));
arm('one Help section dropped from the guide', 'H1', () => runH1(mutate(GUIDE, 'id="hb-perp-grid"', 'id="hb-gone"', 'guide section')));

console.log('\n' + (shipped || armFail ? 'RESULT: ' + shipped + ' shipped failure(s), ' + armFail + ' arm failure(s)' : 'RESULT: all passed'));
process.exit(shipped || armFail ? 1 : 0);
