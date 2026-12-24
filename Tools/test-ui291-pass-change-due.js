/*
 * test-ui291-pass-change-due.js  --  UI-291 (RR Team), found live 2026-12-24
 *
 * The owner set a member's password and the Last Pass Change column stayed a dash, which read
 * as "nothing was saved". VALC clears the date on purpose (VLC-238): the member must choose
 * their own password at the next sign-in. The column and the workbook now say so.
 *
 *   P1  RR password, no change date   -> "Must change at sign-in"
 *   P2  RR password, a change date    -> the date
 *   P3  single sign-on, no date       -> a dash (there is no password to change)
 *   P4  no appSignIn (an older VALC)  -> a dash (no claim)
 *   P5  the workbook's column follows the same four rules
 *
 * rowHtml and the workbook's cell expression are sliced out of the shipped admin-users.html and
 * executed; anchors throw when they move. MUTATIONS re-inject each defect and must turn it red.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'RRV8', 'admin-users.html'), 'utf8').replace(/\r\n/g, '\n');

function between(src, from, to) {
  const a = src.indexOf(from);
  const b = a < 0 ? -1 : src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('anchor moved: ' + from);
  return src.slice(a, b);
}

function run(src) {
  const due = between(src, '  const PASS_CHANGE_DUE', '  // ---------- render ----------');
  const date = between(src, '  function fmtDate(iso)', '  // UI-291:');
  const row = between(src, '  function rowHtml(r)', '  function patchRow(row)');
  const iso = between(src, '  function fmtIsoForExport(iso)', '  async function exportUsersWorkbook()');
  const m = src.match(/fmtIsoForExport\(u\.lastLoginAt\)\s*\|\| '—',\n([^\n]+),\n\s*fmtIsoForExport\(u\.createdAt\)/);
  if (!m) throw new Error('anchor moved: the workbook change-date cell');
  const ctx = vm.createContext({});
  vm.runInContext(
    'const fmt = s => String(s == null ? "" : s), rowHealth = () => "", healthTitle = () => "", signInCell = () => "",'
    + ' SVG_UNLOCK = "", SVG_EDIT = "", SVG_TRASH = "";\n' + date + due + row + iso
    + 'function sheetCell(u) { return ' + m[1] + '; }', ctx);
  const cell = r => {
    ctx.r = r;
    const got = vm.runInContext('rowHtml(r)', ctx).match(/data-label="Last Pass Change">([^<]*)<\/td>/);
    if (!got) throw new Error('the row has no Last Pass Change cell');
    return got[1];
  };
  const sheet = r => { ctx.r = r; return vm.runInContext('sheetCell(r)', ctx); };
  const base = { id: 9, active: true, fullName: 'A', username: 'a', roleName: 'Analyst' };
  const at = '2026-12-24T13:05:09Z', words = 'Must change at sign-in';
  const pw = { ...base, appSignIn: 'Password', passwordChangedAt: null };
  const dated = { ...pw, passwordChangedAt: at };
  const sso = { ...base, appSignIn: 'Entra', passwordChangedAt: null };
  const old = { ...base, passwordChangedAt: null };
  return {
    P1: cell(pw) === words,
    P2: cell(dated) === '2026-12-24',
    P3: cell(sso) === '&mdash;',
    P4: cell(old) === '&mdash;',
    P5: sheet(pw) === words && sheet(dated) === '2026-12-24 13:05:09' && sheet(sso) === '—' && sheet(old) === '—',
  };
}

let bad = 0;
const say = (ok, what) => { console.log((ok ? 'PASS  ' : 'FAIL  ') + what); if (!ok) bad++; };
for (const [k, v] of Object.entries(run(PAGE))) say(v, k);

const RULE = "!r.passwordChangedAt && r.appSignIn === 'Password'";
for (const [what, from, to, turns] of [
  ['the grid goes back to a dash', "(passChangeDue(r) ? PASS_CHANGE_DUE : fmtDate(r.passwordChangedAt))", 'fmtDate(r.passwordChangedAt)', 'P1'],
  ['the words replace a real date', RULE, "r.appSignIn === 'Password'", 'P2'],
  ['single sign-on members are told to change', RULE, '!r.passwordChangedAt && !!r.appSignIn', 'P3'],
  ['an older VALC gets a claim', RULE, "!r.passwordChangedAt && (r.appSignIn || 'Password') === 'Password'", 'P4'],
  ['the workbook goes back to a dash', 'passChangeDue(u) ? PASS_CHANGE_DUE : ', '', 'P5'],
]) {
  if (PAGE.split(from).length !== 2) throw new Error('mutation anchor moved: ' + from);
  say(run(PAGE.replace(from, () => to))[turns] === false, 'mutation caught by ' + turns + ': ' + what);
}
console.log(bad ? bad + ' failed' : 'all passed');
process.exit(bad ? 1 : 0);
