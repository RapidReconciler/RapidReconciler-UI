/*
 * VLC-392: the server migration page's version picker and its submission form (RRUniversity/server-migration.html).
 *
 * What it proves, against the shipped page:
 *   M1 the version picker shows one version's steps (body[data-rr-version]) and remembers the choice
 *   M2 Send stays off until the form is complete, including an IPv4 internal address and a 1..65535 port
 *   M3 while the page cannot seal (no key, or VALC cannot route a migration file yet), the password boxes are off,
 *      Send opens an email to rrsupport with the agreed subject, and nothing downloads
 *   M4 once sealing is on, Send downloads RapidReconciler-migration-<company>.rrprep, marked kind 'migration', that
 *      opens to the passwords, while the email text carries none of them
 *   M5 the markup: the CSS that hides the other version, rr-seal.js loaded before the form's script, and the ids
 *      other pages link to (topic-send-rrsupport, rruser-sid, version)
 *
 * M4 swaps Tools/rr-seal.js's empty key list for a key made for this run and turns its 'migration' kind on, in memory.
 * Two arms each break the page and require a check to go red.
 *
 *   node Tools/test-server-migration-form.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto, createHash } = require('crypto');

const PAGE = path.join(__dirname, '..', 'RRUniversity', 'server-migration.html');
const HTML = fs.readFileSync(PAGE, 'utf8');
const SEAL_SRC = fs.readFileSync(path.join(__dirname, 'rr-seal.js'), 'utf8');
const SEAM_KEYS = 'var RR_SEAL_RECIPIENTS = [];';
const SEAM_KINDS = 'var RR_SEAL_KINDS = { prep: true, migration: false };';

let pass = 0, fail = 0;
function check(what, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + what); }
  else    { fail++; console.log('  FAIL  ' + what + (detail ? '\n          ' + detail : '')); }
}

function inlineScripts(html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) if (!/\bsrc\s*=/i.test(m[1])) out.push(m[2]);
  if (!out.length) throw new Error('no inline script in ' + PAGE);
  return out.join('\n;\n');
}

// ------------------------------------------------------------------ fake DOM

function fakeEl(id, extra) {
  const listeners = {};
  const attrs = {};
  return Object.assign({
    id, value: '', hidden: false, disabled: false, checked: false, textContent: '', placeholder: '', className: '',
    style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; },
    hasAttribute(k) { return k in attrs; }, removeAttribute(k) { delete attrs[k]; },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    fire(t) { (listeners[t] || []).forEach((fn) => fn({ target: this })); },
    closest() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; },
    appendChild() {}, removeChild() {}, remove() {}, click() {}, scrollIntoView() {}
  }, extra || {});
}

function boot(scriptSrc, stored) {
  const byId = {};
  const radios = ['v8', 'v7', 'unsure'].map((v) => fakeEl(null, { value: v, name: 'mig-version' }));
  const docListeners = {};
  const downloads = [];
  const store = Object.assign({}, stored || {});
  let clipboard = null;
  const body = fakeEl('body');
  const document = {
    readyState: 'loading', body,
    getElementById(id) { return byId[id] || (byId[id] = fakeEl(id)); },
    querySelector() { return null; },
    querySelectorAll(sel) { return /input\[name="mig-version"\]/.test(sel) ? radios : []; },
    createElement(tag) {
      return fakeEl(null, { tagName: tag, click() { if (tag === 'a') downloads.push({ name: this.download, href: this.href }); } });
    },
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); }
  };
  const blobs = {};
  let n = 0;
  const window = {
    crypto: webcrypto,
    location: { href: '', hash: '', protocol: 'file:' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    scrollTo() {},
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); }
  };
  const sandbox = {
    window, document, console, history: { replaceState() {} }, setTimeout: () => 0, clearTimeout() {},
    navigator: { clipboard: { writeText(t) { clipboard = t; return Promise.resolve(); } } },
    URL: { createObjectURL(b) { const u = 'blob:' + (++n); blobs[u] = b; return u; }, revokeObjectURL() {} },
    Blob, TextEncoder, btoa, atob, Uint8Array, JSON, String, Error, Promise, encodeURIComponent
  };
  window.document = document;
  vm.createContext(sandbox);
  vm.runInContext(scriptSrc, sandbox);
  (docListeners.DOMContentLoaded || []).forEach((fn) => fn());
  return {
    window, body, store, downloads, el: (id) => document.getElementById(id),
    pick(value) { radios.forEach((r) => { r.checked = r.value === value; }); radios.find((r) => r.value === value).fire('change'); },
    type(id, value) { const e = document.getElementById(id); e.value = value; e.fire('input'); },
    tick(id, on) { const e = document.getElementById(id); e.checked = on !== false; e.fire('change'); },
    clipboard: () => clipboard,
    async lastDownload() {
      const d = downloads[downloads.length - 1];
      return d ? { name: d.name, text: await blobs[d.href].text() } : null;
    }
  };
}

/** A complete application + database move for Acme (fictional), V8. */
function fill(p) {
  p.pick('v8');
  p.type('mig-company', 'Acme');
  p.type('mig-name', 'Pat Lee');
  p.type('mig-email', 'pat@acme.example');
  p.tick('mig-scope-app');
  p.tick('mig-scope-db');
  p.type('mig-app-host', 'RRAPP02');
  p.type('mig-app-ip', '10.0.1.20');
  p.type('mig-db-server', 'SQLPROD02');
  p.type('mig-db-port', '1433');
  p.type('mig-db-version', 'SQL Server 2022');
}

async function pair() {
  const kp = await webcrypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
  const spki = Buffer.from(await webcrypto.subtle.exportKey('spki', kp.publicKey)).toString('base64');
  return { kp, spki, kid: createHash('sha256').update(Buffer.from(spki, 'base64')).digest('hex').slice(0, 16) };
}
async function open(file, p) {
  const f = JSON.parse(file);
  const r = f.recipients.find((x) => x.kid === p.kid);
  const raw = await webcrypto.subtle.decrypt({ name: 'RSA-OAEP' }, p.kp.privateKey, Buffer.from(r.key, 'base64'));
  const aes = await webcrypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
  return { envelope: f, text: Buffer.from(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(f.iv, 'base64') }, aes,
    Buffer.from(f.data, 'base64'))).toString('utf8') };
}

const SECRET = 'Rr;user 7pw';

async function run(src) {
  const r = {};
  // M1: the picker.
  {
    const p = boot(src);
    const before = p.body.getAttribute('data-rr-version');
    p.pick('v7');
    const v7 = p.body.getAttribute('data-rr-version');
    p.pick('unsure');
    const unsure = p.body.getAttribute('data-rr-version');
    const saved = p.store['rr-migration-version'];
    const q = boot(src, { 'rr-migration-version': 'v8' });
    const restored = q.body.getAttribute('data-rr-version');
    r.m1 = before === null && v7 === 'v7' && unsure === null && saved === 'unsure' && restored === 'v8'
      && q.el('mig-version-echo').textContent === 'V8';
    r.m1detail = JSON.stringify({ before, v7, unsure, saved, restored, echo: q.el('mig-version-echo').textContent });
  }
  // M2: Send waits for a complete form.
  {
    const p = boot(src);
    const empty = p.el('mig-send').disabled === true;
    fill(p);
    const full = p.el('mig-send').disabled === false;
    p.type('mig-app-ip', '10.0.1.300');
    const badIp = p.el('mig-send').disabled === true && /internal IP/.test(p.el('mig-missing').textContent);
    p.type('mig-app-ip', '10.0.1.20');
    p.type('mig-db-port', '70000');
    const badPort = p.el('mig-send').disabled === true;
    p.type('mig-db-port', '1433');
    p.tick('mig-scope-jde');
    const jdeShown = p.el('mig-jde-fields').hidden === false;
    const jdeNeeds = p.el('mig-send').disabled === true;
    r.m2 = empty && full && badIp && badPort && jdeShown && jdeNeeds;
    r.m2detail = JSON.stringify({ empty, full, badIp, badPort, jdeShown, jdeNeeds, missing: p.el('mig-missing').textContent });
  }
  // M3: the shipped page cannot seal.
  {
    const p = boot(src);
    fill(p);
    const off = ['mig-rruser-pass', 'mig-jde-pass', 'mig-ssis-pass'].every((id) => p.el(id).disabled === true);
    const notes = p.el('mig-seal-off').hidden === false && p.el('mig-seal-on').hidden === true;
    await p.window.sendMigrationEmail();
    const href = p.window.location.href;
    const subject = decodeURIComponent((/subject=([^&]*)/.exec(href) || [])[1] || '');
    const bodyText = decodeURIComponent((/body=([^&]*)/.exec(href) || [])[1] || '');
    r.m3 = off && notes && href.indexOf('mailto:rrsupport@getgsi.com?') === 0
      && subject === 'RapidReconciler Server Migration Submission — Acme'
      && /Not in this email/.test(bodyText) && /Internal IP address:\s+10\.0\.1\.20/.test(bodyText)
      && p.downloads.length === 0;
    r.m3detail = JSON.stringify({ off, notes, subject, downloads: p.downloads.length, head: bodyText.slice(0, 80) });
  }
  // M4: sealed.
  {
    const k = await pair();
    const sealedSrc = src.replace(SEAM_KEYS, 'var RR_SEAL_RECIPIENTS = [' + JSON.stringify({ kid: k.kid, spki: k.spki }) + '];')
      .replace(SEAM_KINDS, 'var RR_SEAL_KINDS = { prep: true, migration: true };');
    r.seam = sealedSrc.indexOf(SEAM_KEYS) < 0 && sealedSrc.indexOf(SEAM_KINDS) < 0;
    const p = boot(sealedSrc);
    fill(p);
    const on = p.el('mig-rruser-pass').disabled === false && p.el('mig-seal-on').hidden === false;
    p.type('mig-rruser-pass', SECRET);
    await p.window.sendMigrationEmail();
    const d = await p.lastDownload();
    const bodyText = decodeURIComponent((/body=([^&]*)/.exec(p.window.location.href) || [])[1] || '');
    let opened = null;
    try { opened = d ? await open(d.text, k) : null; } catch (e) { opened = { error: String(e) }; }
    r.m4 = on && !!d && d.name === 'RapidReconciler-migration-Acme.rrprep' && !!opened && opened.envelope.kind === 'migration'
      && opened.text.includes('rruser password:') && opened.text.includes(SECRET)
      && !bodyText.includes(SECRET) && /in the encrypted attachment/.test(bodyText) && /^ATTACHMENT: /.test(bodyText);
    r.m4detail = JSON.stringify({ attach: /^ATTACHMENT: /.test(bodyText), marker: /in the encrypted attachment/.test(bodyText), label: !!(opened && opened.text && opened.text.includes("rruser password:")), on, name: d && d.name, kind: opened && opened.envelope && opened.envelope.kind,
      fileHasSecret: !!(opened && opened.text && opened.text.includes(SECRET)), emailHasSecret: bodyText.includes(SECRET) });
  }
  return r;
}

(async () => {
  const src = SEAL_SRC + '\n;\n' + inlineScripts(HTML);

  console.log('Markup:');
  const css = /body\[data-rr-version="v8"\]\s*\[data-ver="v7"\][\s\S]{0,80}body\[data-rr-version="v7"\]\s*\[data-ver="v8"\]\s*\{\s*display:\s*none/.test(HTML);
  const sealTag = HTML.indexOf('<script src="../Tools/rr-seal.js"></script>');
  const formScript = HTML.indexOf('window.sendMigrationEmail');
  const ids = ['topic-send-rrsupport', 'rruser-sid', 'version'].filter((id) => HTML.indexOf('id="' + id + '"') < 0);
  const v8 = (HTML.match(/data-ver="v8"/g) || []).length, v7 = (HTML.match(/data-ver="v7"/g) || []).length;
  check('M5 one version\'s blocks hide by body[data-rr-version], rr-seal.js loads before the form script, and the linked ids exist',
    css && sealTag > 0 && formScript > sealTag && ids.length === 0 && v8 > 0 && v7 > 0,
    JSON.stringify({ css, sealTag, formScript, missingIds: ids, v8, v7 }));

  console.log('Shipped page:');
  const r = await run(src);
  check('M1 the picker sets body[data-rr-version] for V8 or V7, clears it for "Both, or not sure", and remembers the choice', r.m1, r.m1detail);
  check('M2 Send stays off until the form is complete, with an IPv4 internal address and a valid port', r.m2, r.m2detail);
  check('M3 without sealing: password boxes off, Send opens the rrsupport email with the subject, nothing downloads', r.m3, r.m3detail);
  check('M4 seam: the key list and the migration kind replaced in memory', r.seam);
  check('M4 sealed: the .rrprep file is kind migration and opens to the password; the email text has none', r.m4, r.m4detail);

  console.log('Arm: the internal IP check removed');
  {
    const armed = src.replace("if (!isIpv4(val('mig-app-ip'))) out.push('its internal IP address');", '');
    check('arm applied', armed !== src);
    const a = await run(armed);
    check('arm: M2 goes red without the IP check', !a.m2, a.m2detail);
  }
  console.log('Arm: the email text given the password');
  {
    const armed = src.replace("return line(label, '(in the encrypted attachment)');", 'return line(label, v);');
    check('arm 2 applied', armed !== src);
    const a = await run(armed);
    check('arm 2: M4 goes red when the email carries the password', !a.m4, a.m4detail);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
