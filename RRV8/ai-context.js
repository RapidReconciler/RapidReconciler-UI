/*
 * RRV8/ai-context.js -- the page-context producer the AI panel reads (UI-282, AI launcher step 3).
 *
 * WHY. Every V8 AI call carried its page context inside a prompt built by hand at the call site, so nothing but
 * that call site knew which page, view, company or period the reader was on (plan docs/plans/v8-ai-launcher.md,
 * "What the AI widgets pass today"). The launcher's one panel has to ask the page instead. This is where it asks.
 *
 * A page registers ONE producer:
 *
 *   RRV8.aiContext.register({
 *     page:    'home',                       // stable key; defaults to the file name
 *     context: function () { return { view, tab, company, period, focus }; },   // what the reader is looking at
 *     suggest: function () { return [{ text, feature }]; },                      // built from page state, no AI call
 *     ask:     function (question) { return Promise<result>; },                  // the page's own facts builder
 *     feature: 'admin'                            // optional: the default path's AI feature (string or function)
 *   });
 *
 * and calls RRV8.aiContext.changed() when what it would return changes, so the launcher can re-read.
 *
 * `ask` resolves a RESULT, never rejects:  { ok: true, text, slugs, prompt }  or  { ok: false, why }.
 * `why` is a sentence meant to be rendered (the gate's rule, ai-gate.js). A page with no producer, or a producer with
 * no `ask`, gets the default below: the page's name and scope plus the RR University catalog, under the Ask feature
 * (owner 2026-12-19: University answers are part of the AI plan and run under Ask).
 *
 * Suggestions are TEMPLATES FILLED FROM FIGURES THE PAGE ALREADY COMPUTED (owner 2026-12-19, "From page state"):
 * instant, free, true to the screen. Two or three specific ones show, most specific first, then one general one.
 */
(function () {
  window.RRV8 = window.RRV8 || {};
  var MAX_SPECIFIC = 3;
  var _producer = null;

  // One general question per page, shown after the page's own. A page not listed gets the last one.
  var GENERAL = {
    'home':                           'What should I work on first?',
    'transit':                        'What should I work on first?',
    'inventory-asof':                 'How are we trending?',
    'inventory-transactions':         'What do these transaction variances mean?',
    'inventory-cardex-variance':      'What does a cardex variance mean?',
    'inventory-account-rollforward':  'How does the roll-forward work?',
    'accounting-model-review':        'What does the model check look at?',
    '':                               'What does this page do?'
  };

  function pageKey() {
    try {
      var f = String(window.location.pathname || '').split('/').pop() || '';
      return f.replace(/\.html?$/i, '');
    } catch (_) { return ''; }
  }
  // UI-286: config.js puts the database's category on the tab ("[DEV] ", "[QA] "); the strip above the page already
  // says so, and the panel's context line and the prompt are about the page, so the tag comes off here.
  function pageTitle() {
    var t = String((document && document.title) || '');
    return t.replace(/^\s*\[[^\]\n]{1,16}\]\s*/, '').replace(/\s*(—|&mdash;|-)\s*RapidReconciler\s*$/i, '').trim() || pageKey();
  }
  function activeDbName() {
    try { var a = window.RRDB && RRDB.active && RRDB.active(); return (a && a.n) || ''; } catch (_) { return ''; }
  }
  function own(o, k) { return o && Object.prototype.hasOwnProperty.call(o, k) && o[k] != null && o[k] !== ''; }

  /** What the reader is looking at. Always has page, title and database; the producer adds the rest. */
  function current() {
    var c = { page: (_producer && _producer.page) || pageKey(), title: pageTitle(), database: activeDbName(),
              view: '', tab: '', company: '', period: '', focus: null };
    var p = null;
    try { p = (_producer && typeof _producer.context === 'function') ? _producer.context() : null; }
    catch (e) { console.error('[ai-context] the page context failed to build:', e); }
    if (p) Object.keys(c).forEach(function (k) { if (k !== 'page' && own(p, k)) c[k] = p[k]; });
    return c;
  }

  function general(page) { return GENERAL[page] || GENERAL['']; }

  // UI-285 (owner 2026-12-20): "Not all suggested questions need to call AI. For example, What does this page do? can
  // be answered by displaying what was previously opened by the help icon. We can keep token usage down this way."
  // A page that names its help doc (<body data-help-src>, the doc its "?" opened) answers that question with the doc
  // itself, no AI call; a page with no doc still asks AI.
  var HELP_Q = 'What does this page do?';
  function helpSource() {
    var b = document && document.body;
    var src = b && b.getAttribute ? String(b.getAttribute('data-help-src') || '').trim() : '';
    if (!src) return null;
    return { src: src, title: (b.getAttribute('data-help-title') || '').trim() || pageTitle() };
  }
  function isHelpQuestion(q) {
    var norm = function (s) { return String(s || '').trim().toLowerCase().replace(/[\s?.!]+$/, ''); };
    return norm(q) === norm(HELP_Q);
  }

  // The AI feature the default question path runs under: 'ask' (University answers, decision 6) unless the page
  // names another. The admin pages and Home's admin view name 'admin' (decision 8). A function is read at ask time,
  // because Home's view changes under one producer.
  function featureOf() {
    var f = _producer && _producer.feature;
    try { f = (typeof f === 'function') ? f() : f; } catch (_) { f = null; }
    // UI-283: an admin-*.html page asks under admin without registering anything (decision 8).
    if (!f && /^admin-/.test((_producer && _producer.page) || pageKey())) f = 'admin';
    return (f && window.RRAI && RRAI.FEATURES && RRAI.FEATURES.indexOf(f) >= 0) ? f : 'ask';
  }

  /** The suggested questions: the page's own, most specific first, capped, then the page's general one. */
  function suggestions() {
    var page = (_producer && _producer.page) || pageKey();
    var list = [];
    try { list = (_producer && typeof _producer.suggest === 'function') ? (_producer.suggest() || []) : []; }
    catch (e) { console.error('[ai-context] the page suggestions failed to build:', e); list = []; }
    var seen = {}, out = [];
    list.forEach(function (s) {
      var t = s && String(s.text || '').trim();
      if (!t || seen[t.toLowerCase()] || out.length >= MAX_SPECIFIC) return;
      seen[t.toLowerCase()] = 1;
      out.push({ text: t, feature: (s.feature || 'ask') });
    });
    var g = general(page), help = helpSource();
    if (!seen[g.toLowerCase()]) { out.push({ text: g, feature: 'ask', general: true }); seen[g.toLowerCase()] = 1; }
    // UI-285: the page's help, shown in the panel without an AI call, on every page that has a help doc.
    if (help && !seen[HELP_Q.toLowerCase()]) out.push({ text: HELP_Q, feature: 'help', general: true });
    out.forEach(function (s) { if (help && isHelpQuestion(s.text)) { s.feature = 'help'; s.help = true; } });
    return out;
  }

  // The default question path: a page with no builder of its own. The reader's scope rides in the prompt, masked
  // below Full the way every page masks (RRAI.masks), and the University catalog lets the answer cite a guide.
  var _gate = null;
  function gate() {
    if (_gate) return _gate;
    if (!(window.RRV8 && RRV8.aiGate)) return null;
    _gate = RRV8.aiGate({ activeDb: function () { try { return (window.RRDB && RRDB.active) ? RRDB.active() : null; } catch (_) { return null; } } });
    return _gate;
  }
  function defaultPrompt(q, c, level) {
    var masks = !!(window.RRAI && RRAI.masks && RRAI.masks(level));
    var where = 'The reader is on the RapidReconciler "' + c.title + '" page'
      + (c.view ? ', ' + c.view + ' view' : '') + (c.tab ? ', ' + c.tab + ' tab' : '') + '.';
    var scope = [];
    if (c.company) scope.push('company ' + (masks ? 'Entity A' : c.company));
    if (c.period) scope.push('period ' + c.period);
    var docs = (window.RRV8 && RRV8.aiDocs && RRV8.aiDocs.catalogPrompt) ? RRV8.aiDocs.catalogPrompt('token', c.view || 'accountant') : '';
    return 'You are RapidReconciler AI, answering a question about RapidReconciler itself.\n'
      + where + (scope.length ? ' In scope: ' + scope.join(', ') + '.' : '') + '\n'
      + 'You have no figures from this page. Answer how-to and "what does this mean" questions from what RapidReconciler does, '
      + 'in 1 to 3 short bullets. If the question needs figures, say which part of the page shows them; never invent a number.\n'
      + (window.RRV8 && RRV8.dataAccessLine ? RRV8.dataAccessLine(level) + '\n' : '')
      + docs
      + 'Question: ' + q + '\n'
      + (window.RRV8 && RRV8.AI_REGISTER ? RRV8.AI_REGISTER : '');
  }
  function defaultAsk(q) {
    var g = gate();
    if (!g) return Promise.resolve({ ok: false, why: 'The AI assistant did not load on this page. Reload the page; if this persists, contact rrsupport@getgsi.com.' });
    var c = current();
    var feature = featureOf();
    var level = (window.RRAI && RRAI.get) ? RRAI.get(feature) : 'full';
    var prompt = defaultPrompt(q, c, level);
    return g.explain(prompt, { feature: feature }).then(function (r) {
      if (!r || !r.ok) return { ok: false, why: (r && r.why) || 'Could not reach AI just now. Try again in a moment.' };
      var d = (window.RRV8 && RRV8.aiDocs && RRV8.aiDocs.extractDocs) ? RRV8.aiDocs.extractDocs(r.text) : { text: r.text, slugs: [] };
      return { ok: true, text: d.text, slugs: d.slugs, prompt: r.prompt || prompt };
    }, function () { return { ok: false, why: 'Could not reach AI just now. Try again in a moment.' }; });
  }

  /** Ask a question in the page's context. Resolves { ok, text, slugs, prompt } or { ok:false, why }; never rejects. */
  function ask(question) {
    var q = String(question == null ? '' : question).trim();
    if (!q) return Promise.resolve({ ok: false, why: 'Type a question first.' });
    // UI-285: "What does this page do?" on a page with a help doc is the doc, not an AI call (typed or picked).
    var help = isHelpQuestion(q) ? helpSource() : null;
    if (help) return Promise.resolve({ ok: true, text: '', slugs: [], prompt: '', help: help });
    // A producer's ask may return nothing for a view it has no builder for (Home's admin view); that view then takes
    // the default path, like a page with no producer.
    var run;
    try { run = (_producer && typeof _producer.ask === 'function') ? _producer.ask(q) : null; }
    catch (e) { console.error('[ai-context] the page question failed:', e); run = Promise.resolve({ ok: false, why: 'This page could not build the question. Reload the page and try again.' }); }
    if (run == null) run = defaultAsk(q);
    return Promise.resolve(run).then(function (r) {
      if (r && r.ok) return { ok: true, text: String(r.text || ''), slugs: r.slugs || [], prompt: r.prompt || '' };
      return { ok: false, why: (r && r.why) || 'Could not reach AI just now. Try again in a moment.' };
    }, function () { return { ok: false, why: 'Could not reach AI just now. Try again in a moment.' }; });
  }

  function register(p) { _producer = p || null; changed(); }
  function changed() {
    try { window.dispatchEvent(new CustomEvent('rrv8:aicontextchange', { detail: { page: (_producer && _producer.page) || pageKey() } })); } catch (_) {}
  }

  window.RRV8.aiContext = { register: register, changed: changed, current: current, suggestions: suggestions,
                            ask: ask, feature: featureOf, GENERAL: GENERAL, MAX_SPECIFIC: MAX_SPECIFIC,
                            HELP_Q: HELP_Q, helpSource: helpSource,
                            _defaultPrompt: defaultPrompt };
})();
