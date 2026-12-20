/* ============================================================
   help-sidebar.js — builds the shared, right-docked help panel and
   wires the standardized Administrator help triggers to it.

   Two triggers, same panel:
     1. Standard: a dark "?" circle injected into the page header next
        to .topbar-home, from <body data-help-src> / <body data-help-title>.
     2. Legacy: any .help-pill[data-help-src] in the page (being
        migrated to the circle page-by-page).
     3. Band: a .band-help[data-help-src] button on a band's head (the
        Administrator home's bands, owner 2026-11-25, like VALC's band
        Help links). It opens the panel at that band's section; clicking
        it again closes it. While its section is open it reads "Hide help".
        UI-273 (2026-12-09): every analyst and accountant band on Home has
        one too, and those bands are painted AFTER load, so band buttons are
        wired by delegation and found live, never from a list taken at init.
        An icon-only one (.is-icon) has no label span and just turns on.

   - data-help-src   : doc URL, may include a #topic hash.
   - data-help-title : panel title bar text.
   - data-help-trigger="ai" (on <body>): no "?" circle; the V8 AI panel shows the doc instead (UI-285).

   The iframe src gets ?embed=1 inserted before any #hash so the
   embedded doc renders content-only (doc-chrome.js honors embed).

   COMPANION model: opening the panel adds .help-open to <html>, which
   reflows the work page to make room beside the panel (help-sidebar.css)
   rather than covering it. There is no scrim and focus is NOT moved — the
   page stays fully interactive so the user reads help while working. Close
   with the × button, Escape, or by clicking the "?" trigger again.
   It shares the right edge with the V8 AI panel (RRV8/ai-launcher.js): opening one closes the other, through the
   `rrv8:sidepanel` event (UI-283).
   No dependencies.
============================================================ */
(function () {
  'use strict';

  // The standardized header "?" glyph (matches the doc-help icon used elsewhere).
  var HELP_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>' +
    '</svg>';

  // RRV8.GLOSSARY -> panel HTML. ONE string feeds the model and the reader, so the
  // definitions cannot drift apart; this only changes the presentation.
  //
  // Two things are stripped because they are written FOR THE MODEL: the leading
  // preamble (it tells the model which reference this list overrules) and any
  // [GUIDANCE, not for quoting: ...] segment. Showing either to an analyst would be
  // showing them the wiring.
  // The panel is titled "Terms on this page", and until 2026-08-19 it rendered the
  // WHOLE glossary on every page that opted in — so Cardex Variance showed nine
  // Transaction-Variance / Model-DMAAI terms and one that applied. Each entry now
  // carries [ON=surface,...] and the page names its surface in data-help-glossary.
  // ONE catalog, one page-scoped projection — never a second copy of the vocabulary.
  //
  // The tag is stripped before display. It is deliberately NOT stripped from the
  // string handed to the AI (owner call 2026-08-19): a model reading "[ON=cardex]"
  // is told which surface a term belongs to instead of having to infer it.
  //
  // `role` is the page's <body data-view-role>. Only Home sets it; every other page
  // passes '' and gets GLOSSARY as before. On Home each view lists the words on its
  // own screen (UI-238, UI-243):
  //   analyst     GLOSSARY entries with no [VIEWS=] tag, or one naming the analyst
  //   accountant  RRV8.ACCT_TERMS first, then only the GLOSSARY entries tagged
  //               [VIEWS=...accountant...]
  //   admin       RRV8.ADMIN_TERMS alone
  //   none        nothing: that view is a no-access notice
  // ACCT_TERMS and ADMIN_TERMS are not in GLOSSARY because GLOSSARY goes into every
  // analyst prompt. Tools/test-admin-home-help.js runs this per view.
  function glossaryHtml(surface, role) {
    var R = window.RRV8 || {};
    // [source, view its lines must be tagged for ('' = no view filter)]
    var parts = role === 'admin'      ? [[R.ADMIN_TERMS, '']]
              : role === 'none'       ? []
              : role === 'accountant' ? [[R.ACCT_TERMS, ''], [R.GLOSSARY, 'accountant']]
              : role === 'analyst'    ? [[R.GLOSSARY, 'analyst']]
              :                         [[R.GLOSSARY, '']];
    var esc = function (t) {
      return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    };
    var tagList = function (m) {
      return m ? m[1].split(',').map(function (s) { return s.trim().toLowerCase(); }) : null;
    };
    var items = [], untagged = [], lines = [];
    parts.forEach(function (p) {
      String(p[0] || '').split('\n').forEach(function (l) { lines.push([l, p[1]]); });
    });
    lines.forEach(function (pair) {
      var line = pair[0], need = pair[1];
      if (line.indexOf('- ') !== 0) return;              // drops the preamble
      var on = line.match(/\[ON=([^\]]*)\]/);
      if (need) {
        // A GLOSSARY entry with no VIEWS tag is the analyst's alone.
        var views = tagList(line.match(/\[VIEWS=([^\]]*)\]/)) || ['analyst'];
        if (views.indexOf(need) < 0) return;             // not on THIS view's screen
      }
      var body = line.slice(2)
        .replace(/\s*\[GUIDANCE[^\]]*\]\s*/g, '')
        .replace(/\s*\[ON=[^\]]*\]\s*/g, '')
        .replace(/\s*\[VIEWS=[^\]]*\]\s*/g, '')
        .trim();
      var cut = body.indexOf(': ');
      if (cut < 0) return;
      if (surface) {
        if (!on) {
          // Fail OPEN, but not silently. Hiding an authored term because someone
          // forgot a tag is worse than showing one extra; showing every term on
          // every page WITHOUT saying so is how this bug lived this long.
          untagged.push(body.slice(0, cut));
        } else if (on[1].split(',').map(function (s) { return s.trim().toLowerCase(); })
                        .indexOf(surface) < 0) {
          return;                                        // not a term on THIS page
        }
      }
      items.push('<dt>' + esc(body.slice(0, cut)) + '</dt><dd>' + esc(body.slice(cut + 2)) + '</dd>');
    });
    if (untagged.length) {
      try { console.warn('[help-sidebar] glossary entries with no [ON=] tag, so shown on every page: ' + untagged.join(' | ')); } catch (_) {}
    }
    if (!items.length) return '<div class="help-gloss-empty">No terms defined for this page.</div>';
    return '<div class="help-gloss">'
      + '<p class="help-gloss-lede">What the words on this screen mean. These are RapidReconciler\u2019s'
      + ' definitions \u2014 where a term is also used elsewhere in accounting, the meaning here is the one'
      + ' the screen is using.</p>'
      + '<dl>' + items.join('') + '</dl></div>';
  }

  function init() {
    var pills = document.querySelectorAll('.help-pill[data-help-src]');
    // UI-273: the band buttons are read live (bandPillsNow), because a page may paint them later.
    var bandPills = document.querySelectorAll('.band-help[data-help-src]');
    function bandPillsNow() { return document.querySelectorAll('.band-help[data-help-src]'); }
    var bodySrc = document.body.getAttribute('data-help-src');
    // A page may declare the GLOSSARY alone, with no doc. The analyst work pages
    // (Home, Transaction Variance, Cardex Variance) have no help doc of their own
    // and are exactly where the vocabulary questions get asked.
    var wantsGloss = document.body.hasAttribute('data-help-glossary')
                  && !!(window.RRV8 && window.RRV8.GLOSSARY);
    if (!pills.length && !bandPills.length && !bodySrc && !wantsGloss) return;

    var helpBtn = null;  // the header "?" trigger, if this page has one

    var drawer = document.createElement('aside');
    drawer.className = 'help-drawer';
    drawer.setAttribute('role', 'complementary');  // companion, not a modal dialog
    drawer.setAttribute('aria-label', 'Help');
    drawer.innerHTML =
      '<div class="help-drawer-head">' +
        '<span class="help-drawer-title"></span>' +
        '<button type="button" class="help-drawer-close" aria-label="Close help">' +
          '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
        '</button>' +
      '</div>' +
      '<iframe class="help-drawer-frame" title="Help content" loading="lazy"></iframe>' +
      '<div class="help-drawer-gloss" hidden></div>';

    document.body.appendChild(drawer);

    var titleEl  = drawer.querySelector('.help-drawer-title');
    var frame    = drawer.querySelector('.help-drawer-frame');
    var closeBtn = drawer.querySelector('.help-drawer-close');
    var glossEl = drawer.querySelector('.help-drawer-gloss');

    // Insert embed=1 as a query param BEFORE any #hash, preserving the hash so
    // the SPA doc still deep-links to its topic.
    function embedSrc(src) {
      var hashIdx = src.indexOf('#');
      var hash = hashIdx >= 0 ? src.slice(hashIdx) : '';
      var base = hashIdx >= 0 ? src.slice(0, hashIdx) : src;
      var sep  = base.indexOf('?') >= 0 ? '&' : '?';
      return base + sep + 'embed=1' + hash;
    }

    function isOpen() { return drawer.classList.contains('is-open'); }

    // The band pill whose section the panel shows, or null. Any other way of opening or closing the panel clears it.
    var activeBand = null;
    function paintBandPills() {
      var bp = bandPillsNow();
      for (var i = 0; i < bp.length; i++) {
        var on = isOpen() && bp[i] === activeBand;
        bp[i].classList.toggle('is-on', on);
        bp[i].setAttribute('aria-expanded', on ? 'true' : 'false');
        var label = bp[i].querySelector('span');
        if (label) label.textContent = on ? 'Hide help' : 'Help';
      }
    }

    function show(el, on) { if (el) el.hidden = !on; }
    // UI-283: one side panel at a time (owner 2026-12-19). The V8 AI panel (RRV8/ai-launcher.js) shares this edge:
    // each announces itself when it opens and closes when the other does.
    function announce() {
      try { window.dispatchEvent(new CustomEvent('rrv8:sidepanel', { detail: { panel: 'help' } })); } catch (_) {}
    }
    window.addEventListener('rrv8:sidepanel', function (e) { if (e.detail && e.detail.panel !== 'help' && isOpen()) close(); });
    function openGlossary() {
      announce();
      titleEl.textContent = 'Terms on this page';
      // '1' (or an empty value) keeps the old show-everything behaviour for any page
      // that has not declared a surface yet.
      var gs = String(document.body.getAttribute('data-help-glossary') || '').trim().toLowerCase();
      var role = String(document.body.getAttribute('data-view-role') || '').trim().toLowerCase();
      glossEl.innerHTML = glossaryHtml((gs && gs !== '1') ? gs : '', role);
      show(glossEl, true); show(frame, false);
      document.documentElement.classList.add('help-open');
      drawer.classList.add('is-open');
      if (helpBtn) helpBtn.setAttribute('aria-expanded', 'true');
      activeBand = null; paintBandPills();
    }

    function openSrc(src, title, band) {
      announce();
      titleEl.textContent = title || 'How this works';
      var want = embedSrc(src);
      // Reload only when the target changes — keeps the panel snappy on reopen.
      if (frame.getAttribute('src') !== want) frame.setAttribute('src', want);
      show(glossEl, false); show(frame, true);
      document.documentElement.classList.add('help-open');  // reflow the page beside the panel
      drawer.classList.add('is-open');
      if (helpBtn) helpBtn.setAttribute('aria-expanded', 'true');
      activeBand = band || null; paintBandPills();
      // Companion panel: do NOT move focus — the page keeps the user's focus.
    }

    function close() {
      document.documentElement.classList.remove('help-open');
      drawer.classList.remove('is-open');
      if (helpBtn) helpBtn.setAttribute('aria-expanded', 'false');
      activeBand = null; paintBandPills();
    }

    // Standard trigger: inject the "?" circle into the header next to Home. UI-285: a page whose help is reached only
    // through the V8 AI panel (<body data-help-trigger="ai">: RRV8/ai-context.js shows the doc for "What does this
    // page do?") gets no circle; its data-help-src still names the doc.
    var aiOnly = document.body.getAttribute('data-help-trigger') === 'ai';
    if ((bodySrc || wantsGloss) && !aiOnly) {
      var btnTitle = document.body.getAttribute('data-help-title')
                  || (bodySrc ? 'How this works' : 'Terms on this page');
      helpBtn = document.createElement('button');
      helpBtn.type = 'button';
      helpBtn.className = 'topbar-help';
      helpBtn.setAttribute('aria-label', btnTitle);
      helpBtn.setAttribute('title', btnTitle);
      helpBtn.setAttribute('aria-expanded', 'false');
      helpBtn.innerHTML = HELP_ICON;
      // The circle toggles the companion panel open/closed.
      helpBtn.addEventListener('click', function () {
        if (isOpen()) { close(); return; }
        // No doc on this page -> the panel IS the glossary.
        if (!bodySrc && wantsGloss) openGlossary(); else openSrc(bodySrc, btnTitle);
      });

      // Anchor order: the header Home link, then the page's own header bar. The
      // floating fallback below is a LAST resort and is refused on glossary-only
      // pages -- home.html carries a fixed bottom action bar (.home-actions) that a
      // fixed bottom-right circle would sit on top of, and a work page is not the
      // place to discover that. Better no trigger than a trigger over the controls.
      // Anchor candidates in order of preference. The scope band is the top chrome on
      // the analyst work pages, which have neither a header Home link nor .app-header.
      // UI-238 (2026-10-28): a page whose controls live somewhere else names that place
      // with [data-help-host], and the circle joins it there. Home needs this: it hides
      // its .app-header (retired in #299), so a circle mounted there was invisible on
      // Home for every role. The owner found it looking for the "?" step 5 points at.
      var host = document.querySelector('[data-help-host]');
      if (host) host.appendChild(helpBtn);
      var home = host ? null : (document.querySelector('.topbar-home')
             || document.querySelector('.app-header')
             || document.querySelector('.tx-scope-band, .cxv-scope-band'));
      var isBar = home && (home.classList.contains('app-header')
               || home.classList.contains('tx-scope-band')
               || home.classList.contains('cxv-scope-band'));
      if (home && home.parentNode && isBar) {
        // Page header bar: the circle rides inside it, at the end.
        home.appendChild(helpBtn);
        helpBtn.style.marginLeft = 'auto';
      } else if (home && home.parentNode) {
        home.parentNode.insertBefore(helpBtn, home);
        // When Home is the auto-pushed right-edge item (no .topbar-extras
        // wrapper), carry the auto margin on the circle so [?][Home] cluster
        // together at the right rather than the circle drifting left.
        if (!(home.closest && home.closest('.topbar-extras'))) {
          helpBtn.style.marginLeft = 'auto';
          home.style.marginLeft = '10px';
        }
      } else if (bodySrc && !host) {
        // No header at all. A page with a real help DOC still gets the floating
        // circle (the old behaviour); a glossary-only page does not -- see above.
        helpBtn.style.position = 'fixed';
        helpBtn.style.right = '22px';
        helpBtn.style.bottom = '22px';
        helpBtn.style.width = '46px';
        helpBtn.style.height = '46px';
        helpBtn.style.zIndex = '90';
        document.body.appendChild(helpBtn);
      }
    }

    // Legacy trigger: wire any in-page .help-pill elements.
    for (var i = 0; i < pills.length; i++) {
      (function (p) {
        p.addEventListener('click', function () {
          openSrc(p.getAttribute('data-help-src'), p.getAttribute('data-help-title'));
        });
      })(pills[i]);
    }
    // Band pills toggle their own section. Delegated, in the CAPTURE phase, so a band painted after
    // load works and the click never reaches the band head it sits in (a head that folds, a card
    // chevron, a face button): stopPropagation here stops it before any of those see it.
    document.addEventListener('click', function (e) {
      var p = e.target && e.target.closest ? e.target.closest('.band-help[data-help-src]') : null;
      if (!p) return;
      e.stopPropagation();
      e.preventDefault();
      if (isOpen() && activeBand === p) { close(); return; }
      openSrc(p.getAttribute('data-help-src'), p.getAttribute('data-help-title'), p);
    }, true);
    // Both a doc AND a glossary: one head toggle rather than a second trigger in
    // the page chrome. The panel is already the place the reader is looking.
    if (bodySrc && wantsGloss) {
      var tBtn = document.createElement('button');
      tBtn.type = 'button';
      tBtn.className = 'help-drawer-terms';
      tBtn.textContent = 'Terms';
      tBtn.addEventListener('click', function () {
        if (glossEl.hidden) { openGlossary(); tBtn.textContent = 'Help'; }
        else { openSrc(bodySrc, document.body.getAttribute('data-help-title') || 'How this works'); tBtn.textContent = 'Terms'; }
      });
      closeBtn.parentNode.insertBefore(tBtn, closeBtn);
    }
    closeBtn.addEventListener('click', close);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isOpen()) close();
    });

    // Contextual scroll: while the panel is OPEN, clicking any control that
    // carries data-help-topic="anchor-id" scrolls the embedded doc to that
    // section's heading. The control's own action (open a modal, etc.) still
    // runs — we never preventDefault; we just nudge the help alongside it.
    // No-op when the panel is closed, so a plain Edit click stays a plain edit.
    function scrollHelpTo(anchorId) {
      if (!anchorId) return;
      var doc = null;
      try { doc = frame.contentDocument; } catch (_) { doc = null; }
      if (doc) {
        var el = doc.getElementById(anchorId);
        if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      // UI-211: a released V8 frames the knowledge base from its published site, another
      // origin, so contentDocument is null and the scroll above cannot run. Changing only
      // the #fragment of the frame's URL scrolls it there without reloading the doc.
      var src = frame.getAttribute('src');
      if (!src) return;
      var want = src.split('#')[0] + '#' + encodeURIComponent(anchorId);
      if (src !== want) frame.setAttribute('src', want);
    }
    document.addEventListener('click', function (e) {
      if (!isOpen()) return;
      var t = e.target.closest ? e.target.closest('[data-help-topic]') : null;
      if (t) scrollHelpTo(t.getAttribute('data-help-topic'));
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
