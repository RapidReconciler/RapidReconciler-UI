/*
 * RRV8/ai-launcher.js -- the AI launcher and its panel (UI-283, AI launcher step 4).
 *
 * One button (option C: a blue tile with a graduation cap and a sparkle, owner 2026-12-19) opens one right-docked
 * panel that already knows the page: it reads RRV8.aiContext (ai-context.js) for where the reader is, the suggested
 * questions and how a question is answered. The panel never builds a prompt itself.
 *
 * PLACEMENT. The bottom-right corner of every page, Home and In Transit included (UI-285, owner 2026-12-20: "right
 * justified and in the same place on all the screens"; Home's and In Transit's bottom bar hosted it until then). When
 * the help "?" floats in that corner too (a page with no header), the "?" moves above the launcher.
 *
 * ONE PANEL AT A TIME (owner 2026-12-19). The help drawer (Tools/help-sidebar.js) and this panel share the right
 * edge: opening either dispatches `rrv8:sidepanel` with its name, and each closes when the other opens.
 *
 * COMPANION, like help: the page reflows beside the panel (html.ai-open) and stays usable. Close with the x, Escape,
 * or the launcher again.
 */
(function () {
  'use strict';
  window.RRV8 = window.RRV8 || {};
  if (window.RRV8.aiLauncher) return;   // loaded twice: keep the first

  var ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M11 6.5 2.5 10.5 11 14.5l8.5-4z"/>' +
      '<path d="M6 12.4v3.6c0 1.5 2.3 2.7 5 2.7s5-1.2 5-2.7v-3.6"/>' +
      '<path d="M19.5 10.5v4.2"/>' +
      '<path d="M19.2 2.2l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" fill="currentColor" stroke-width="1"/>' +
    '</svg>';
  var CLOSE_ICON =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  var TITLE = 'RapidReconciler AI';

  var btn = null, drawer = null, ctxEl = null, logEl = null, suggEl = null, form = null, input = null, sendBtn = null;
  var busy = false, turn = 0;

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function isOpen() { return !!(drawer && drawer.classList.contains('is-open')); }

  // The context line: the page, and the company and period when the page has them. Read fresh on every paint.
  function contextLine() {
    var C = window.RRV8.aiContext;
    var c = C ? C.current() : { title: document.title };
    var parts = [c.title];
    if (c.company) parts.push('Company ' + c.company);
    if (c.period) parts.push(c.period);
    return parts.filter(Boolean).join(' · ');
  }

  function paintSuggestions() {
    if (!suggEl) return;
    var C = window.RRV8.aiContext;
    var list = C ? C.suggestions() : [];
    suggEl.innerHTML = '';
    list.forEach(function (s) {
      var b = el('button', 'ai-drawer-chip' + (s.general ? ' is-general' : ''));
      b.type = 'button';
      b.textContent = s.text;
      b.addEventListener('click', function () { ask(s.text); });
      suggEl.appendChild(b);
    });
    suggEl.hidden = !list.length;
  }

  function paint() {
    if (!drawer) return;
    ctxEl.textContent = contextLine();
    paintSuggestions();
  }

  function open() {
    if (!drawer) return;
    try { window.dispatchEvent(new CustomEvent('rrv8:sidepanel', { detail: { panel: 'ai' } })); } catch (_) {}
    paint();
    document.documentElement.classList.add('ai-open');
    drawer.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
    if (input && !busy) { try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); } }
  }
  function close() {
    if (!drawer) return;
    document.documentElement.classList.remove('ai-open');
    drawer.classList.remove('is-open');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  // UI-285: an answer that is the page's help doc (ai-context.js, "What does this page do?"): the same view the help
  // "?" opened (the doc with ?embed=1 before its #section, help-sidebar.js embedSrc), no AI call, and a line saying
  // where it came from with the doc in a new tab.
  function embedSrc(src) {
    var i = src.indexOf('#'), hash = i >= 0 ? src.slice(i) : '', base = i >= 0 ? src.slice(0, i) : src;
    return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'embed=1' + hash;
  }
  function renderHelp(aEl, help) {
    aEl.classList.add('is-help');
    aEl.textContent = '';
    var frame = el('iframe', 'ai-drawer-help');
    frame.setAttribute('title', help.title);
    frame.setAttribute('src', embedSrc(help.src));
    var foot = el('div', 'ai-drawer-help-foot');
    foot.appendChild(document.createTextNode('From this page’s help · '));
    var a = el('a');
    a.setAttribute('href', help.src);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener');
    a.textContent = 'Open in a new tab ↗';
    foot.appendChild(a);
    aEl.appendChild(frame);
    aEl.appendChild(foot);
  }

  // One question: echo it, show that the answer is coming, then the answer or the reason there is none. A doc the
  // answer cites becomes a "Learn more" link (ai-docs.js) and the prompt it sent sits under "What was sent" (RRAI).
  function ask(question) {
    var q = String(question == null ? '' : question).trim();
    if (!q || busy || !window.RRV8.aiContext) return Promise.resolve(null);
    if (!isOpen()) open();
    busy = true;
    if (sendBtn) sendBtn.disabled = true;
    var n = ++turn;
    var item = el('div', 'ai-drawer-turn');
    var qEl = el('div', 'ai-drawer-q'); qEl.textContent = q;
    var aEl = el('div', 'ai-drawer-a is-thinking'); aEl.textContent = 'Thinking…';
    aEl.setAttribute('aria-live', 'polite');
    item.appendChild(qEl); item.appendChild(aEl);
    logEl.appendChild(item);
    logEl.hidden = false;
    item.scrollIntoView && item.scrollIntoView({ block: 'end', behavior: 'smooth' });
    return window.RRV8.aiContext.ask(q).then(function (r) {
      aEl.classList.remove('is-thinking');
      if (r.ok && r.help) { renderHelp(aEl, r.help); return r; }
      aEl.classList.toggle('is-why', !r.ok);
      aEl.textContent = r.ok ? r.text : r.why;
      if (r.ok && r.slugs && r.slugs.length && window.RRV8.aiDocs && window.RRV8.aiDocs.renderStrip) {
        window.RRV8.aiDocs.renderStrip(item, r.slugs, 'aiDrawerDocs' + n);
      }
      if (r.ok && r.prompt && window.RRAI && window.RRAI.showSent) window.RRAI.showSent(aEl, r.prompt);
      return r;
    }).then(function (r) {
      busy = false;
      if (sendBtn) sendBtn.disabled = false;
      paintSuggestions();   // the answer may have changed the page (Home's grid actions)
      return r;
    });
  }

  function build() {
    btn = el('button', 'rr-ai-launch', ICON);
    btn.type = 'button';
    btn.setAttribute('aria-label', TITLE);
    btn.setAttribute('title', 'Ask ' + TITLE);
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', function () { if (isOpen()) close(); else open(); });

    // Built element by element (not one innerHTML string) so Tools/test-ui283-ai-launcher.js can run it in node.
    drawer = el('aside', 'ai-drawer');
    drawer.setAttribute('role', 'complementary');
    drawer.setAttribute('aria-label', TITLE);
    drawer.setAttribute('translate', 'no');
    var head = el('div', 'ai-drawer-head');
    head.appendChild(el('span', 'ai-drawer-mark', ICON));
    var title = el('span', 'ai-drawer-title'); title.textContent = TITLE; head.appendChild(title);
    var closeBtn = el('button', 'ai-drawer-close', CLOSE_ICON);
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close ' + TITLE);
    closeBtn.addEventListener('click', close);
    head.appendChild(closeBtn);
    ctxEl = el('div', 'ai-drawer-ctx');
    var body = el('div', 'ai-drawer-body');
    logEl = el('div', 'ai-drawer-log'); logEl.hidden = true;
    suggEl = el('div', 'ai-drawer-sugg'); suggEl.hidden = true;
    body.appendChild(logEl); body.appendChild(suggEl);
    form = el('form', 'ai-drawer-form');
    input = el('textarea', 'ai-drawer-input');
    input.rows = 2;
    input.setAttribute('placeholder', 'Ask a question…');
    input.setAttribute('aria-label', 'Ask ' + TITLE);
    sendBtn = el('button', 'ai-drawer-send');
    sendBtn.type = 'submit';
    sendBtn.textContent = 'Ask';
    form.appendChild(input); form.appendChild(sendBtn);
    drawer.appendChild(head); drawer.appendChild(ctxEl); drawer.appendChild(body); drawer.appendChild(form);
    function submitInput() {
      var q = input.value;
      if (!String(q).trim() || busy) return;
      input.value = '';
      ask(q);
    }
    form.addEventListener('submit', function (e) { e.preventDefault(); submitInput(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitInput(); }
    });
    document.body.appendChild(drawer);
  }

  function place() {
    btn.classList.add('is-float');
    document.body.classList.add('has-ai-float');
    // The corner is the launcher's on every page (UI-285). A help "?" floating there too (help-sidebar.js, a page
    // with no header) steps up above it.
    var helpFloat = document.querySelector('.topbar-help');
    if (helpFloat && helpFloat.style.position === 'fixed') {
      helpFloat.style.bottom = '80px';
      helpFloat.classList.add('is-above-ai');
    }
    document.body.appendChild(btn);
  }

  function mount() {
    if (btn || !window.RRV8.aiContext || !document.body) return;
    build();
    place();
    window.addEventListener('rrv8:sidepanel', function (e) { if (e.detail && e.detail.panel !== 'ai') close(); });
    window.addEventListener('rrv8:aicontextchange', function () { if (isOpen()) paint(); });
    // A second tile where the launcher cannot be reached (UI-284: Home's entry modals cover the bottom bar). Any
    // [data-ai-open] element opens the panel; an empty one gets the launcher's icon.
    Array.prototype.forEach.call(document.querySelectorAll('[data-ai-open]'), function (b) { if (!b.innerHTML) b.innerHTML = ICON; });
    document.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-ai-open]') : null;
      if (t) { e.preventDefault(); open(); }
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && isOpen()) close(); });
  }

  window.RRV8.aiLauncher = { open: open, close: close, isOpen: isOpen, ask: ask, mount: mount, ICON: ICON };

  // After help-sidebar.js has placed its "?" (it mounts on DOMContentLoaded too), so the corner check above sees it.
  function later() { setTimeout(mount, 0); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', later);
  else later();
})();
