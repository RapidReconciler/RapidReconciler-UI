/*
 * rr-seal.js: the one place GSI's VALC public keys are listed, and the one function that seals a customer submission
 * to them. Loaded by every page that sends GSI something sealed:
 *
 *   GSIRRSales/rr-installation-prep.html   kind 'prep'       (VLC-298: the pre-install submission)
 *   RRUniversity/server-migration.html     kind 'migration'  (VLC-392: the server migration submission)
 *
 * Before VLC-392 the list lived inside the prep page as PREP_RECIPIENTS. A second page with its own copy would mean
 * Prod's key pasted into one page and not the other, so both pages read it from here.
 *
 * RR_SEAL_RECIPIENTS: { kid, spki } for the Prod VALC only, copied from Prod's GET /api/v1/admin/prep-key (owner
 * 2026-12-09, "Prod key only": every submission is sealed to every entry, and QA serves no customers). The public key
 * is not a secret. While the list is empty no page seals, and each page keeps its password fields switched off.
 *
 * RR_SEAL_KINDS: whether VALC can route a file of that kind yet. A migration file sealed before VALC knows the kind
 * would be opened by onboarding as an installation prep submission, so 'migration' stays false until VLC-392 phase 2
 * (VALC routing kind 'migration' to the Server Migration page) is running on Prod.
 *
 * The file is { format: 'rrprep', v: 1, company, kind?, recipients: [{ kid, key }], iv, data }: AES-256-GCM over the
 * UTF-8 text with a random 12-byte iv, the AES key wrapped with RSA-OAEP (SHA-256) for each recipient. 'kind' is left
 * out for a prep file, so prep files are byte-for-byte the shape VALC has always read.
 * ⚠ The same sealing as RapidReconciler-Valc /js/prep-crypto.js seal() and PrepKeyService.seal. Change all or none.
 */
(function (w) {
  var RR_SEAL_RECIPIENTS = [];
  var RR_SEAL_KINDS = { prep: true, migration: false };

  function b64(bytes) {
    var s = '';
    var a = new Uint8Array(bytes);
    for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s);
  }
  function unb64(text) {
    var s = atob(text);
    var a = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  }

  /** Whether a page sending this kind of submission seals it: a key is listed and VALC can route the kind. */
  function sealing(kind) {
    return RR_SEAL_RECIPIENTS.length > 0 && RR_SEAL_KINDS[kind] === true;
  }

  /** Seal text for every listed key; resolves to the file's text, or rejects with why not. */
  async function seal(text, company, kind) {
    if (!sealing(kind)) throw new Error('This page cannot encrypt a ' + kind + ' submission yet.');
    var subtle = w.crypto && w.crypto.subtle;
    if (!subtle) throw new Error('This browser cannot encrypt. Use a current Microsoft Edge or Google Chrome.');
    var aes = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
    var iv = w.crypto.getRandomValues(new Uint8Array(12));
    var data = await subtle.encrypt({ name: 'AES-GCM', iv: iv }, aes, new TextEncoder().encode(text));
    var raw = await subtle.exportKey('raw', aes);
    var wrapped = [];
    for (var i = 0; i < RR_SEAL_RECIPIENTS.length; i++) {
      var r = RR_SEAL_RECIPIENTS[i];
      var pub = await subtle.importKey('spki', unb64(r.spki), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
      wrapped.push({ kid: r.kid, key: b64(await subtle.encrypt({ name: 'RSA-OAEP' }, pub, raw)) });
    }
    var file = { format: 'rrprep', v: 1, company: company || '' };
    if (kind !== 'prep') file.kind = kind;
    file.recipients = wrapped;
    file.iv = b64(iv);
    file.data = b64(data);
    return JSON.stringify(file);
  }

  /** Download text as a file; resolves when the browser has been handed it. */
  function download(text, name) {
    var d = w.document;
    var url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    var a = d.createElement('a');
    a.href = url; a.download = name;
    d.body.appendChild(a); a.click(); d.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  w.RRSeal = { sealing: sealing, seal: seal, download: download };
})(window);
