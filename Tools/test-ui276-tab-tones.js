/* test-ui276-tab-tones.js -- behaviour test for UI-276: Home's tab pills carry their tab's state.
 *
 *   node Tools/test-ui276-tab-tones.js
 *
 * Owner 2026-12-15: "Can the tab pills themselves be green or amber to focus the analyst better?" Each analyst tab
 * takes the state of its day-brief chip (_analystBriefChips), the same chip step 1's "Across your tabs" quotes.
 *
 * The shipped TAB_TONE, _subNavTones and _railChipsSet are EXTRACTED from home.html and run against a small fake tab
 * strip; the tones' CSS is read from home-frame.css.
 *
 *   T1  chips land (Data Health attn, Transaction Variance clean, Cardex checking): amber, green, plain; Reports plain;
 *       the toned tabs say their chip's text to a screen reader
 *   T2  a chip changes state: the old tone goes, the new one comes
 *   T3  chips for another company than the one on screen tone nothing
 *   T4  the accountant view tones nothing
 *   T5  "could not check" (open) is plain, not amber
 *   C1  home-frame.css styles both tones
 *
 * MUTATION CONTROLS: (a) _railChipsSet without the tone call reddens T1 and T2; (b) open mapped to amber reddens T5.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const HOME = read('RRV8/home.html');
const CSS = read('RRV8/home-frame.css');
const START = '  var TAB_TONE = ';
const END = '\n    if (_viewRole() === \'analyst\') renderWalkRail(_curSubView(), _acctData);\n  }';

function extract(src) {
  const i = src.indexOf(START), j = src.indexOf(END, i);
  if (i < 0 || j < 0 || src.indexOf(START, i + 1) >= 0) { console.log('HARNESS BROKEN: anchors'); process.exit(1); }
  return src.slice(i, j + END.length);
}

function tab(key) {
  const cls = new Set(['subnav-tab']), attrs = { 'data-sv': key };
  return {
    classList: { add: (c) => cls.add(c), remove: (...cs) => cs.forEach((c) => cls.delete(c)), contains: (c) => cls.has(c) },
    getAttribute: (n) => (n in attrs ? attrs[n] : null),
    setAttribute: (n, v) => { attrs[n] = String(v); },
    removeAttribute: (n) => { delete attrs[n]; },
    tone() { return cls.has('is-tone-attn') ? 'amber' : cls.has('is-tone-clean') ? 'green' : 'plain'; },
    said() { return attrs['aria-description'] || ''; }
  };
}

function harness(src, role, soloCo) {
  const tabs = ['work', 'txvar', 'reports', 'rpt'].map(tab);
  const nav = { querySelectorAll: () => tabs };
  const sb = { console, _viewRole: () => role, _analystSoloCo: soloCo, _curSubView: () => 'work', _acctData: null,
               renderWalkRail: () => {}, $: (id) => (id === 'subNav' ? nav : null), _railChips: null };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext('var _railChips = null;\n' + extract(src) + '\nglobalThis.__set = _railChipsSet;', sb);
  const by = (k) => tabs.find((t) => t.getAttribute('data-sv') === k);
  return { set: (co, chips) => sb.__set(co, chips), by };
}
const CHIPS = [
  { key: 'work', label: 'Data Health', text: '2 categories need your attention', state: 'attn' },
  { key: 'txvar', label: 'Transaction Variance', text: 'Clean — nothing open to act on', state: 'clean' },
  { key: 'reports', label: 'Cardex', text: 'Checking…', state: 'wait' }
];

let failures = 0, reds = [];
function check(name, ok, detail) {
  if (!ok) { failures++; reds.push(name.slice(0, 2)); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + name + (ok ? '' : '   ' + JSON.stringify(detail)));
}

function suite(src, label) {
  failures = 0; reds = [];
  console.log(label);
  let h = harness(src, 'analyst', '90001');
  h.set('90001', CHIPS);
  const t1 = ['work', 'txvar', 'reports', 'rpt'].map((k) => h.by(k).tone());
  check('T1 Data Health amber, Transaction Variance green, Cardex (checking) and Reports plain; toned tabs say why',
    JSON.stringify(t1) === JSON.stringify(['amber', 'green', 'plain', 'plain'])
    && h.by('work').said() === '2 categories need your attention' && h.by('reports').said() === '', { t1, said: h.by('work').said() });
  h.set('90001', [{ key: 'work', text: 'Clean', state: 'clean' }, { key: 'txvar', text: '$5', state: 'attn' }]);
  const t2 = [h.by('work').tone(), h.by('txvar').tone()];
  check('T2 a chip that changes state swaps the tone', JSON.stringify(t2) === JSON.stringify(['green', 'amber']), t2);
  h = harness(src, 'analyst', '90002');
  h.set('90001', CHIPS);
  check('T3 chips for another company tone nothing', h.by('work').tone() === 'plain' && h.by('txvar').tone() === 'plain',
    [h.by('work').tone(), h.by('txvar').tone()]);
  h = harness(src, 'accountant', '90001');
  h.set('90001', CHIPS);
  check('T4 the accountant view tones nothing', h.by('work').tone() === 'plain', h.by('work').tone());
  h = harness(src, 'analyst', '90001');
  h.set('90001', [{ key: 'work', text: 'Nothing found, but 1 category could not be checked', state: 'open' }]);
  check('T5 "could not check" is plain, not amber', h.by('work').tone() === 'plain', h.by('work').tone());
  return reds.slice();
}

const shipped = suite(HOME, 'shipped');
const shippedFail = failures;
const cssOk = /\.subnav-tab\.is-tone-attn\s*\{[^}]*amber-pale/.test(CSS) && /\.subnav-tab\.is-tone-clean\s*\{[^}]*green-pale/.test(CSS);
check('C1 home-frame.css styles both tones (amber-pale, green-pale)', cssOk, null);
// The active toned tab keeps its fill and takes a 2px border in the tone's strong colour (owner 2026-12-15).
const activeRule = (t) => (CSS.match(new RegExp('\\.subnav-tab\\.is-tone-' + t + '\\.is-active\\s*\\{([^}]*)\\}')) || [])[1] || '';
const actOk = ['attn:amber', 'clean:green'].every((p) => {
  const [t, c] = p.split(':'), r = activeRule(t);
  return new RegExp('background:\\s*var\\(--' + c + '-pale\\)').test(r) && new RegExp('inset 0 0 0 2px var\\(--' + c + '\\)').test(r);
});
check('C2 the active toned tab keeps its fill and has a 2px border in its tone', actOk, { attn: activeRule('attn'), clean: activeRule('clean') });
const total = shippedFail + (cssOk ? 0 : 1) + (actOk ? 0 : 1);

function arm(name, from, to, want) {
  const m = HOME.replace(from, to);
  if (m === HOME) { console.log('ARM ' + name + ': HARNESS BROKEN, substitution missed'); process.exit(1); }
  const r = suite(m, 'ARM ' + name);
  const ok = JSON.stringify(r) === JSON.stringify(want);
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ARM ' + name + ' reddens ' + want.join(',') + (ok ? '' : ' (got ' + r.join(',') + ')'));
  return ok;
}
const a1 = arm('chips land without toning the tabs', "list: (chips || []).slice() };\n    _subNavTones();", "list: (chips || []).slice() };", ['T1', 'T2']);
const a2 = arm('open reads amber', "var TAB_TONE = { attn: 'is-tone-attn',", "var TAB_TONE = { open: 'is-tone-attn', attn: 'is-tone-attn',", ['T5']);

const bad = total + (a1 ? 0 : 1) + (a2 ? 0 : 1);
console.log(bad ? '\nFAILED (' + bad + ')' : '\nall passed');
process.exit(bad ? 1 : 0);
