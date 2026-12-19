#!/usr/bin/env node
/**
 * VLC-188 (owner ruling 2026-10-31: "Mask it and merge"). On Enhanced (`scrubbed`), every company, account,
 * branch, business unit and item must reach the AI as a generic label, never its real number
 * (RRV8.dataAccessLine's Scrubbed line, and the capability guide: "At the lower levels, company identities stay
 * masked"). Home and cardex masked before the call; As Of and the account roll-forward only TOLD the model to,
 * and sent the real values. The Transactions narration, which the row was filed against, only runs at Full
 * (`wantAi = _txAiTier() === 'full'`), so it never needed masking.
 *
 * Runs the pages' REAL prompt builders in a VM with only the network stubbed, and reads the text that would be
 * POSTed to api/v1/ai/explain.
 *
 *   A1  As Of grid facts on Enhanced: no company, branch or business-unit number; generic labels; amounts kept
 *   A2  As Of trend block on Enhanced: no item or branch; "Item 1"; amount kept
 *   A3  As Of typed question, the whole prompt sent, on Enhanced: no identifier anywhere
 *   R1  Roll-forward brief on Enhanced: no company or account number; "Entity A", "Account 1"
 *   B1  As Of grid facts on Basic (UI-254, owner ruling 2026-11-01 "Basic masks too"): no identifier; Entity A
 *   B3  As Of typed question on Basic, the whole prompt sent: no identifier anywhere
 *   BR  Roll-forward brief on Basic: no company or account number
 *   M1  RRAI.masks itself: docs/grounded and scrubbed mask, full does not, an unknown tier masks
 *   C1  CONTROL, Full: every identifier above IS in the prompt, so the harness can see them
 *
 * The pages call config.js's RRAI.masks; the harness runs the real TIERS, norm() and masks out of config.js.
 *
 * MUTATION CONTROLS: the cases are re-run on copies of the pages with masking switched off (As Of's asofScrub
 * returns false; the roll-forward's `scrub` is false). Every Enhanced case must go red on them, or the test
 * could not have caught the defect it guards.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ASOF = fs.readFileSync(path.join(ROOT, 'RRV8/inventory-asof.html'), 'utf8').replace(/\r\n/g, '\n');
const RF = fs.readFileSync(path.join(ROOT, 'RRV8/inventory-account-rollforward.html'), 'utf8').replace(/\r\n/g, '\n');
const CONFIG = fs.readFileSync(path.join(ROOT, 'RRV8/config.js'), 'utf8').replace(/\r\n/g, '\n');

// Brace-matched, comment- and string-aware (same slicer as test-asof-typed-trend.js).
function sliceBlock(src, startIdx) {
  let depth = 0;
  for (let i = src.indexOf('{', startIdx); i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && n === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      for (i++; i < src.length; i++) {
        if (src[i] === '\\') { i++; continue; }
        if (src[i] === q) break;
      }
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(startIdx, i + 1); }
  }
  throw new Error('unbalanced block from index ' + startIdx);
}
function extractFn(html, name, file, prefix) {
  const at = html.indexOf('\n  ' + (prefix || 'function ') + name + '(');
  if (at < 0) { console.log('HARNESS BROKEN: ' + name + '() not found in ' + file); process.exit(1); }
  return sliceBlock(html, at + 1);
}
function extractLine(html, re, what) {
  const m = html.match(re);
  if (!m) { console.log('HARNESS BROKEN: ' + what + ' not found'); process.exit(1); }
  return m[0];
}

// UI-254: the pages decide masking through config.js's RRAI.masks. The harness runs the REAL TIERS, norm() and
// masks from config.js (not a copy), so a change to which tiers mask is what the cases below see.
function rraiSource(config) {
  const tiers = extractLine(config, /\n  var TIERS *= [^\n]*/, 'RRAI TIERS');
  const norm = extractFn(config, 'norm', 'config.js');
  const masks = extractLine(config, /\n    masks: function \(t\) \{[^\n]*\}/, 'RRAI.masks').trim();
  return tiers + '\n' + norm + '\nvar RRAI = { norm: norm, ' + masks + ' };\n';
}

// Fictional reserve values (CLAUDE.md): company 9XXXX, business unit 9......
const CO = '90002', BU = '9123456', BRANCH = 'B100', ITEM = 'ITEM-A', ACCT = '9123456.141818', GL = 'IN30';
const IDS = [CO, BU, BRANCH, ITEM];

function loadAsof(page, tier, cfg) {
  const st = { prompts: [] };
  const sb = {
    console: { warn() {}, log() {} },
    window: { RRV8: { readSessionScope: () => ({ activeCompanies: [CO] }) } },
    RRV8: {},
    _data: { _meta: { period: '2025-08-28' } },
    _curCtx: { code: 'USD' },
    _sym: () => '$',
    _viewRows: [
      { Amount: 1500000, Branch: BRANCH, GLClass: GL, LongAccount: BU + '.141818' },
      { Amount: 250000, Branch: 'B200', GLClass: GL, LongAccount: '9123457.141818' },
    ],
    // `tier` is one level for every feature, or {_: <no feature, i.e. the plan>, ask: ..., drafting: ...} (VLC-234).
    asofEffTier: (f) => (tier && typeof tier === 'object') ? (f && tier[f] != null ? tier[f] : tier._) : tier,
    asofAnswer: () => {},
    _ensureSolo: () => CO,
    reconciliationFilterFromSession: () => ({ companies: [CO] }),
    rrFetch: (area, opts) => {
      if (area === 'inventory/reconciliation/history') {
        return Promise.resolve({ points: [{ period: '2025-07-03', perpetualBalance: 16911096.43 },
                                          { period: '2025-08-28', perpetualBalance: 17000000.00 }] });
      }
      if (area === 'inventory/reconciliation/value-bridge') {
        return Promise.resolve({ periods: [{ period: '2025-08-28', change: 88903.57, volume: 120000, cost: -31096.43,
          other: 0, topVolume: [{ itemNumber: ITEM, branch: BRANCH, amount: 374540.49 }], topCost: [] }] });
      }
      // UI-280: no AI route here. As Of's AI call goes through its one gate below; a direct POST is a regression.
      return Promise.reject(new Error('unexpected route ' + area));
    },
    // UI-280: the page's gate (RRV8.aiGate in ai-gate.js, whose own suites test it). Records the whole prompt sent.
    _asofGate: { text: (prompt) => { st.prompts.push(prompt); return Promise.resolve('ok'); }, offWhy: () => ({ why: 'off' }) },
    ASOF_GATE_MISSING: 'the gate did not load',
  };
  vm.createContext(sb);
  vm.runInContext(rraiSource(cfg || CONFIG), sb, { filename: 'config.js:RRAI' });
  const F = (n, p) => extractFn(page, n, 'inventory-asof.html', p);
  // UI-255: asofAsk also keeps the AI Assistant page's samples through asofKeepSample.
  const src = 'let _asofAiBusy = false;\nlet _asofLastAsk = null;\nlet _asofSampleTier = null;\n'
    + extractLine(page, /\n  let _asofTrendData = null;[^\n]*/, '_asofTrendData declaration') + '\n'
    + extractLine(page, /\n  const _fmtAgg = [^\n]*/, '_fmtAgg') + '\n'
    + ['formatPeriod', 'curMoney', 'asofScrub', 'asofMasker', 'asofScopeText', 'asofAggregates', 'asofFacts',
       'asofHistoryBlock', 'asofTrendPrompt', 'asofFreeTextPrompt', 'asofTrendData', 'asofAiExplain', 'asofKeepSample', 'asofAsk']
      .map((n) => F(n)).join('\n')
    + '\n' + F('loadAsOfPeriodHistory', 'async function ')
    + '\n' + F('loadAsOfValueBridge', 'async function ');
  vm.runInContext(src, sb, { filename: 'inventory-asof.html:ai' });
  const ask = async (text) => { sb.asofAsk(null, text); await new Promise((r) => setTimeout(r, 30)); };
  return { sb, st, ask };
}

function loadRf(page, tier, cfg) {
  const sb = {
    window: { RRV8: { dataAccessLine: () => '' } },
    RRV8: {},
    state: { company: CO },
    effTier: () => tier,
  };
  vm.createContext(sb);
  vm.runInContext(rraiSource(cfg || CONFIG), sb, { filename: 'config.js:RRAI' });
  vm.runInContext(extractFn(page, 'briefPrompt', 'inventory-account-rollforward.html'), sb,
    { filename: 'inventory-account-rollforward.html:brief' });
  const sum = {
    gl: { rows: 3, accts: [{ acct: ACCT }, { acct: '9123457.141818' }] },
    varc: { rows: 2, accts: [{ acct: ACCT }] },
    unk: { rows: 0, accts: [] },
  };
  return sb.briefPrompt(sum);
}

let failures = 0, reds = [];
function check(id, name, ok, detail) {
  if (!ok) { failures++; reds.push(id); }
  console.log('  ' + (ok ? 'ok  ' : 'FAIL') + '  ' + id + ' ' + name + (ok ? '' : '   ' + (detail || '')));
}
const leaks = (text, ids) => ids.filter((x) => text.indexOf(x) >= 0);

async function runCases(asof, rf, cfg) {
  reds = [];
  cfg = cfg || CONFIG;
  {
    const { sb } = loadAsof(asof, 'scrubbed', cfg);
    const facts = sb.asofFacts();
    check('A1', 'As Of grid facts on Enhanced carry no company, branch or business-unit number',
      leaks(facts, [CO, BU, BRANCH, 'B200', '9123457']).length === 0 && /Entity A/.test(facts)
        && /Branch 1/.test(facts) && /Business unit 1/.test(facts) && facts.indexOf('$1,500,000.00') >= 0 && facts.indexOf(GL) >= 0,
      JSON.stringify(facts));
    const block = sb.asofHistoryBlock([{ period: '2025-08-28', value: 17000000 }],
      [{ period: '2025-08-28', change: 1, volume: 1, cost: 0, other: 0,
         topVolume: [{ itemNumber: ITEM, branch: BRANCH, amount: 374540.49 }], topCost: [] }]);
    check('A2', 'As Of trend block on Enhanced names "Item 1", no item or branch, amount kept',
      leaks(block, [ITEM, BRANCH]).length === 0 && /Item 1 \$374,540\.49/.test(block), JSON.stringify(block));
  }
  {
    const { st, ask } = loadAsof(asof, 'scrubbed', cfg);
    await ask('How are we trending?');
    const p = st.prompts[0] || '';
    check('A3', 'the whole typed As Of prompt sent on Enhanced holds no identifier',
      p.length > 0 && leaks(p, IDS).length === 0, 'leaked ' + JSON.stringify(leaks(p, IDS)) + ' (prompt ' + p.length + ' chars)');
  }
  {
    // VLC-234: the plan is Full and the administrator set Ask to Enhanced. The call goes out as Enhanced, so the
    // masking must read the Ask level, not the plan. Merged as `asofEffTier()` it read the plan and sent real numbers.
    const { st, ask } = loadAsof(asof, { _: 'full', ask: 'scrubbed', drafting: 'full' }, cfg);
    await ask('How are we trending?');
    const p = st.prompts[0] || '';
    check('A4', 'plan Full + Ask set to Enhanced: the typed As Of prompt holds no identifier',
      p.length > 0 && leaks(p, IDS).length === 0, 'leaked ' + JSON.stringify(leaks(p, IDS)) + ' (prompt ' + p.length + ' chars)');
  }
  {
    const brief = loadRf(rf, 'scrubbed', cfg);
    check('R1', 'the roll-forward brief on Enhanced names "Entity A" and "Account 1", no company or account number',
      leaks(brief, [CO, ACCT, '9123457']).length === 0 && /Entity A/.test(brief) && /Account 1, Account 2/.test(brief),
      JSON.stringify(brief.slice(0, 300)));
  }
  // UI-254 (owner ruling 2026-11-01, "Basic masks too"): the same prompts on Basic ('grounded').
  {
    const { sb } = loadAsof(asof, 'grounded', cfg);
    const facts = sb.asofFacts();
    check('B1', 'As Of grid facts on Basic carry no company, branch or business-unit number',
      leaks(facts, [CO, BU, BRANCH, 'B200', '9123457']).length === 0 && /Entity A/.test(facts)
        && facts.indexOf('$1,500,000.00') >= 0, JSON.stringify(facts));
  }
  {
    const { st, ask } = loadAsof(asof, 'grounded', cfg);
    await ask('How are we trending?');
    const p = st.prompts[0] || '';
    check('B3', 'the whole typed As Of prompt sent on Basic holds no identifier',
      p.length > 0 && leaks(p, IDS).length === 0, 'leaked ' + JSON.stringify(leaks(p, IDS)) + ' (prompt ' + p.length + ' chars)');
  }
  {
    const brief = loadRf(rf, 'grounded', cfg);
    check('BR', 'the roll-forward brief on Basic names "Entity A" and "Account 1", no company or account number',
      leaks(brief, [CO, ACCT, '9123457']).length === 0 && /Entity A/.test(brief) && /Account 1, Account 2/.test(brief),
      JSON.stringify(brief.slice(0, 300)));
  }
  {
    // VALC's own name for Basic is 'docs' (ai/health maxLevel, the feature levels); norm() maps it.
    const sb = {}; vm.createContext(sb); vm.runInContext(rraiSource(cfg), sb);
    const got = ['docs', 'grounded', 'scrubbed', 'full', 'bogus'].map((t) => t + '=' + sb.RRAI.masks(t)).join(' ');
    check('M1', 'RRAI.masks: Basic (docs or grounded) and Enhanced mask, Full does not, an unknown tier masks',
      got === 'docs=true grounded=true scrubbed=true full=false bogus=true', got);
  }
  {
    const { st, ask } = loadAsof(asof, 'full', cfg);
    await ask('How are we trending?');
    const p = st.prompts[0] || '';
    const brief = loadRf(rf, 'full', cfg);
    check('C1', 'CONTROL, Full: the identifiers ARE in both prompts, so the harness can see them',
      leaks(p, IDS).length === IDS.length && leaks(brief, [CO, ACCT]).length === 2,
      'asof has ' + JSON.stringify(leaks(p, IDS)) + ', brief has ' + JSON.stringify(leaks(brief, [CO, ACCT])));
  }
  return reds.slice();
}

(async () => {
  console.log('VLC-188 / UI-254: Enhanced and Basic mask identifiers before the AI call');
  const real = await runCases(ASOF, RF);
  const realFailures = failures;

  console.log('\nMutation: masking switched off on both pages (every Enhanced and Basic case must go red)');
  const SCRUB = "function asofScrub() { return RRAI.masks(asofEffTier('ask')); }";
  const asofOff = ASOF.replace(SCRUB, 'function asofScrub() { return false; }');
  const rfOff = RF.replace('var scrub=RRAI.masks(effTier());', 'var scrub=false;');
  if (asofOff === ASOF || rfOff === RF) { console.log('HARNESS BROKEN: mutation did not apply'); process.exit(1); }
  failures = 0;
  const mutated = await runCases(asofOff, rfOff);
  const want = ['A1', 'A2', 'A3', 'A4', 'R1', 'B1', 'B3', 'BR'];
  const caught = want.every((id) => mutated.indexOf(id) >= 0) && ['C1', 'M1'].every((id) => mutated.indexOf(id) < 0);
  console.log('  ' + (caught ? 'ok  ' : 'FAIL') + '  mutation caught by ' + JSON.stringify(mutated) + ' (want ' + JSON.stringify(want) + ', C1 and M1 still green)');

  // The VLC-188/VLC-234 merge bug: masking read the plan (no feature) while the call went out at the Ask level.
  console.log('\nMutation: As Of masks at the plan instead of the Ask feature (A4 must go red, A1-A3 stay green)');
  const asofPlan = ASOF.replace(SCRUB, 'function asofScrub() { return RRAI.masks(asofEffTier()); }');
  if (asofPlan === ASOF) { console.log('HARNESS BROKEN: plan mutation did not apply'); process.exit(1); }
  failures = 0;
  const planRed = await runCases(asofPlan, RF);
  const caught2 = planRed.indexOf('A4') >= 0 && ['A1', 'A2', 'A3', 'C1'].every((id) => planRed.indexOf(id) < 0);
  console.log('  ' + (caught2 ? 'ok  ' : 'FAIL') + '  plan mutation caught by ' + JSON.stringify(planRed) + ' (want ["A4"])');

  // UI-254's defect: only Enhanced masked. Revert config.js's helper to that and every Basic case must go red,
  // while Enhanced and the Full control stay green.
  console.log('\nMutation: RRAI.masks back to Enhanced-only (B1, B3, BR, M1 must go red; A1-A4, R1, C1 stay green)');
  const MASKS = "masks: function (t) { return norm(t) !== 'full'; }";
  const cfgOld = CONFIG.replace(MASKS, "masks: function (t) { return norm(t) === 'scrubbed'; }");
  if (cfgOld === CONFIG) { console.log('HARNESS BROKEN: helper mutation did not apply'); process.exit(1); }
  failures = 0;
  const oldRed = await runCases(ASOF, RF, cfgOld);
  const caught3 = ['B1', 'B3', 'BR', 'M1'].every((id) => oldRed.indexOf(id) >= 0)
    && ['A1', 'A2', 'A3', 'A4', 'R1', 'C1'].every((id) => oldRed.indexOf(id) < 0);
  console.log('  ' + (caught3 ? 'ok  ' : 'FAIL') + '  helper mutation caught by ' + JSON.stringify(oldRed) + ' (want ["B1","B3","BR","M1"])');

  const total = realFailures + (caught ? 0 : 1) + (caught2 ? 0 : 1) + (caught3 ? 0 : 1);
  console.log('\n' + (total === 0 ? 'PASS' : 'FAIL') + ': ' + (real.length ? real.length + ' real case(s) red: ' + real.join(',') : 'all real cases green')
    + (caught ? ', mutation caught' : ', mutation NOT caught') + (caught2 ? ', plan mutation caught' : ', plan mutation NOT caught')
    + (caught3 ? ', helper mutation caught' : ', helper mutation NOT caught'));
  process.exit(total === 0 ? 0 : 1);
})();
